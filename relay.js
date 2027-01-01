import {scheduler} from './stagger.js'
import {savedRows,report} from './report.js'
import {route,assignments} from './sessions.js'
import {randomUUID} from 'node:crypto'
import http from 'node:http'
import {randomBytes} from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import os from 'node:os'
import {spawn} from 'node:child_process'
import {pathToFileURL} from 'node:url'
import {setTimeout as delay} from 'node:timers/promises'
import {snapshot,ask,retryAt} from './codex.js'

const port=8317
const origin='http://127.0.0.1:'+port
const dir=path.join(os.homedir(),'.codex-relay')
function key() {
  fs.mkdirSync(dir,{recursive:true,mode:0o700})
  const file=path.join(dir,'relay.key')
  try { fs.writeFileSync(file,randomBytes(32).toString('hex'),{mode:0o600,flag:'wx'}) }
  catch(e) { if(e.code!=='EEXIST') throw e }
  const secret=fs.readFileSync(file,'utf8')
  if(!/^[0-9a-f]{64}$/.test(secret)) throw Error('Invalid relay.key')
  return secret
}

export function server(secret,check=snapshot,execute=ask,pins=assignments(path.join(dir,'sessions'))) {
  const running=new Set()
  let loading
  const read=()=>loading??=check().finally(()=>{loading=null})
  return http.createServer(async(req,res)=>{
    const reply=(code,data)=>{
      if(res.destroyed) return
      res.writeHead(code,{'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store'})
      res.end(JSON.stringify(data))
    }
    if(req.headers.origin || req.headers.authorization!=='Bearer '+secret) return reply(401,{error:'unauthorized'})
    if(req.method==='GET' && req.url==='/health') return reply(200,{service:'codex-relay',busy:running.size>0,running:running.size})
    if(req.method==='GET' && req.url==='/quota') {
      try {
        const state=await read()
        const counts=pins.counts()
        const decision=route(state.rows,null,state.selected,new Set(counts.keys()))
        return reply(200,{...state,selected:decision.account??null,sessions:Object.fromEntries(counts)})
      } catch {return reply(503,{error:'quota_unavailable'})}
    }
    if(req.method!=='POST'||!['/ask','/lease','/release','/touch'].includes(req.url)) return reply(404,{error:'route'})
    let body
    try {
      const chunks=[]
      let n=0
      for await(const data of req) {
        if((n+=data.length)>131072) return reply(413,{error:'size'})
        chunks.push(data)
      }
      body=JSON.parse(Buffer.concat(chunks))
    } catch {return reply(400,{error:'json'})}
    const session=body?.session??(req.url==='/ask'?randomUUID():null)
    if(typeof session!=='string'||!/^[a-zA-Z0-9._:-]{1,128}$/.test(session)) return reply(400,{error:'session'})
    if(running.has(session)) return reply(409,{error:'session_busy'})
    if(req.url==='/release'||req.url==='/touch') {
      try {
        if(req.url==='/release') pins.release(session)
        else {
          const account=pins.get(session)
          if(!account) return reply(404,{error:'session'})
          pins.set(session,account)
        }
        return reply(200,{session,ok:true})
      } catch {return reply(503,{error:'state'})}
    }
    if(req.url==='/ask' && (typeof body?.input!=='string'||!body.input.trim()||
       (body.model!==undefined && (typeof body.model!=='string'||!/^[a-zA-Z0-9][a-zA-Z0-9._-]{0,79}$/.test(body.model)))))
      return reply(400,{error:'input'})
    running.add(session)
    const ctl=new AbortController()
    const timer=setTimeout(()=>ctl.abort(),180000)
    res.on('close',()=>ctl.abort())
    let account
    try {
      const state=await read()
      const previous=pins.get(session)
      const decision=route(state.rows,previous,state.selected,pins.occupied(),req.url==='/lease'?body.failed:undefined)
      if(decision.error) return reply(decision.status,{session,...decision})
      account=decision.account
      if(ctl.signal.aborted) return
      pins.set(session,account)
      if(req.url==='/lease') return reply(200,{session,account,switched:!!previous&&previous!==account})
      const text=await execute(account,body.input,body.model,ctl.signal)
      reply(200,{session,account,switched:!!previous && previous!==account,text})
    } catch(e) {
      if(e.message==='limit') {
        const state=await read().catch(()=>null)
        reply(429,{error:'limit',session,account,retryAt:state?retryAt(state.rows.filter(x=>x.name===account)):null})
      } else reply(ctl.signal.aborted?504:502,{error:ctl.signal.aborted?'timeout':'execution',session,account})
    } finally {running.delete(session);clearTimeout(timer)}
  })
}

async function main() {
  const [action='status',...args]=process.argv.slice(2)
  if(action==='report') {
    const counts=assignments(path.join(dir,'sessions')).counts()
    const rows=savedRows(path.join(dir,'quota'))
    console.log('Dữ liệu đã lưu · UTC+7 · codex-relay quota để cập nhật')
    console.table(report(rows,counts))
    return
  }
  const secret=key()
  const stagger=scheduler(dir)
  if(action==='serve') {
    const svc=server(secret)
    svc.on('error',e=>{console.error(e.code);process.exitCode=1})
    svc.listen(port,'127.0.0.1',()=>stagger.start())
    return
  }
  if(action==='stagger') stagger.command(args[0])
  if(!['stagger','status','quota','ask','lease','release','touch'].includes(action)) throw Error('codex-relay status | report | stagger [on|off|status] | quota | ask [--session id] [text] | release id')
  const headers={authorization:'Bearer '+secret,'content-type':'application/json'}
  const health=()=>fetch(origin+'/health',{headers,signal:AbortSignal.timeout(2000)}).then(r=>r.json())
  let state
  try {state=await health()} catch {
    const proc=spawn(process.execPath,[process.argv[1],'serve'],{cwd:import.meta.dirname,
      detached:true,windowsHide:true,stdio:'ignore'})
    proc.unref()
    for(let i=0;i<25&&!state;i++) {await delay(120);state=await health().catch(()=>null)}
  }
  if(state?.service!=='codex-relay') throw Error('Relay unavailable on 127.0.0.1:8317')
  if(action==='stagger') return stagger.report(savedRows(path.join(dir,'quota')))
  if(action==='status') return console.log(JSON.stringify(state))
  const opts={headers}
  if(['lease','release','touch'].includes(action)) {
    opts.method='POST'
    opts.body=JSON.stringify({session:args[0],failed:args[1]})
  }
  if(action==='ask') {
    let session=process.env.CODEX_RELAY_SESSION||process.env.WT_SESSION?.replace(/[{}]/g,'')
    if(args[0]==='--session') {
      args.shift()
      session=args.shift()
      if(!session) throw Error('Missing session ID')
    }
    const input=args.length?args.join(' '):fs.readFileSync(0,'utf8')
    opts.method='POST'
    opts.body=JSON.stringify({input,session,model:process.env.CODEX_RELAY_MODEL||undefined})
  }
  const r=await fetch(origin+'/'+action,opts)
  console.log(JSON.stringify(await r.json(),null,2))
  if(!r.ok) process.exitCode=1
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href)
  main().catch(e=>{console.error(e.message);process.exitCode=1})
