import fs from 'node:fs'
import {createHash,randomUUID} from 'node:crypto'
import path from 'node:path'
import {pick,retryAt} from './codex.js'

// Only a confirmed empty window releases a session's assignment.
export function route(rows,previous,preferred) {
  if(previous) {
    const pinned=rows.find(r=>r.name===previous)
    if(!pinned || pinned.error) return {status:503,error:'pinned_unavailable',account:previous}
    if(pinned.hour.left>0 && pinned.week.left>0) {
      if(pinned.blocked) return {status:429,error:'blocked',account:previous}
      return {account:previous}
    }
  }
  const next=pick(rows,preferred)
  if(next) return {account:next.name}
  return {status:rows.some(r=>r.error)?503:429,error:'no_capacity',retryAt:retryAt(rows)}
}

export function assignments(dir) {
  const file=id=>path.join(dir,createHash('sha256').update(id).digest('hex')+'.json')
  return {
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
      fs.writeFileSync(tmp,JSON.stringify({account}),{mode:0o600})
      fs.renameSync(tmp,file(id))
    }
  }
}
