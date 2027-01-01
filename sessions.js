import fs from 'node:fs'
import {createHash,randomUUID} from 'node:crypto'
import path from 'node:path'
import {pick,retryAt} from './codex.js'

// Only a confirmed empty window releases a session's assignment.
export function route(rows,previous,preferred,occupied=new Set(),failed) {
  if(previous) {
    const pinned=rows.find(r=>r.name===previous)
    if(!pinned || pinned.error) return {status:503,error:'pinned_unavailable',account:previous}
    if(pinned.hour.left>0 && pinned.week.left>0) {
      if(pinned.blocked) return {status:429,error:'blocked',account:previous}
      return {account:previous}
    }
  }
  const group=r=>r.group??r.name
  const busy=new Set(rows.filter(r=>occupied.has(r.name)).map(group))
  const excluded=new Set(rows.filter(r=>r.name===failed ||
    (!r.error && (r.hour.left===0 || r.week.left===0))).map(group))
  const eligible=rows.filter(r=>!excluded.has(group(r)))
  const free=eligible.filter(r=>!busy.has(group(r)))
  // The monitor verifies a reset before reusing the original profile.
  const next=pick(free,preferred)??pick(eligible,preferred)??
    (failed ? pick(rows.filter(r=>r.name===failed),preferred) : undefined)
  if(next) return {account:next.name}
  return {status:rows.some(r=>r.error)?503:429,error:'no_capacity',retryAt:retryAt(rows)}
}

export function assignments(dir) {
  const file=id=>path.join(dir,createHash('sha256').update(id).digest('hex')+'.json')
  return {
    occupied() { return new Set(this.counts().keys()) },
    counts() {
      const used=new Map()
      if(!fs.existsSync(dir)) return used
      for(const entry of fs.readdirSync(dir)) {
        if(!/^[a-f0-9]{64}\.json$/.test(entry)) continue
        const record=JSON.parse(fs.readFileSync(path.join(dir,entry),'utf8'))
        if(record.until>Date.now()) used.set(record.account,(used.get(record.account)??0)+1)
      }
      return used
    },
    release(id) { fs.rmSync(file(id),{force:true}) },
    get(id) {
      try {
        const record=JSON.parse(fs.readFileSync(file(id),'utf8'))
        if(typeof record.account!=='string'||!record.account) throw Error('invalid assignment')
        return record.account
      } catch(e) {if(e.code!=='ENOENT') throw e}
    },
    set(id,account) {
      fs.mkdirSync(dir,{recursive:true,mode:0o700})
      const tmp=file(id)+'.'+randomUUID()
      fs.writeFileSync(tmp,JSON.stringify({account,until:Date.now()+30*60*1000}),{mode:0o600})
      fs.renameSync(tmp,file(id))
    }
  }
}
