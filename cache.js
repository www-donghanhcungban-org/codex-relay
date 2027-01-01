import path from 'node:path'
import fs from 'node:fs'
import {randomUUID} from 'node:crypto'

export function resumeTime(row) {
  if(row?.error || !row?.hour || !row.week) return null
  const empty=[row.hour,row.week].filter(w=>w.left===0)
  return empty.length ? Math.max(...empty.map(w=>w.reset||0))||null : null
}

export function quotaCache(directory,now=()=>Math.floor(Date.now()/1000)) {
  fs.mkdirSync(directory,{recursive:true,mode:0o700})
  return async (name,query,{fresh=false}={})=>{
    const file=path.join(directory,'profile-'+name+'.json')
    if(!fresh) {
      let old
      try {old=JSON.parse(fs.readFileSync(file,'utf8'))}
      catch(e) {if(e.code!=='ENOENT') return {name,error:'cache_unreadable'}}
      if(old?.name===name && old.retryAt>now()) return {...old,cached:true}
    }
    const row=await query(name)
    if(row.error) return row
    const checkedAt=now()
    const reset=resumeTime(row)
    const limited=row.blocked||row.hour.left===0||row.week.left===0
    // Unknown or stale reset time: retry quota discovery after a short backoff.
    const retryAt=limited?(reset>checkedAt?reset:checkedAt+60):null
    const record={...row,checkedAt,retryAt}
    const tmp=file+'.'+randomUUID()
    fs.writeFileSync(tmp,JSON.stringify(record),{mode:0o600})
    fs.renameSync(tmp,file)
    return record
  }
}
