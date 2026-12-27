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
  let busy=false
  let loading
  const read=()=>loading??=check().finally(()=>{loading=null})
  return http.createServer(async(req,res)=>{
    const reply=(code,data)=>{
      if(res.destroyed) return
      res.writeHead(code,{'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store'})
      res.end(JSON.stringify(data))
    }
    if(req.headers.origin || req.headers.authorization!=='Bearer '+secret) return reply(401,{error:'unauthorized'})
    if(req.method==='GET' && req.url==='/health') return reply(200,{service:'codex-relay',busy})
    if(req.method==='GET' && req.url==='/quota') {
      try {return reply(200,await read())} catch {return reply(503,{error:'quota_unavailable'})}
    }
    if(req.method!=='POST'||req.url!=='/ask') return reply(404,{error:'route'})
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
    if(typeof body?.input!=='string'||!body.input.trim()||
       (body.model!==undefined && (typeof body.model!=='string'||!/^[a-zA-Z0-9][a-zA-Z0-9._-]{0,79}$/.test(body.model))))
      return reply(400,{error:'input'})
    const session=body.session??randomUUID()
    if(typeof session!=='string'||!/^[a-zA-Z0-9._:-]{1,128}$/.test(session)) return reply(400,{error:'session'})
    if(busy) return reply(503,{error:'busy'})
    busy=true
    const ctl=new AbortController()
    const timer=setTimeout(()=>ctl.abort(),180000)
    res.on('close',()=>ctl.abort())
    let account
    try {
      const state=await read()
      const previous=pins.get(session)
      const decision=route(state.rows,previous,state.selected)
      if(decision.error) return reply(decision.status,{session,...decision})
      account=decision.account
      if(ctl.signal.aborted) return
      if(previous!==account) pins.set(session,account)
      const text=await execute(account,body.input,body.model,ctl.signal)
      reply(200,{session,account,switched:!!previous && previous!==account,text})
    } catch(e) {
      if(e.message==='limit') {
        const state=await read().catch(()=>null)
        reply(429,{error:'limit',session,account,retryAt:state?retryAt(state.rows.filter(x=>x.name===account)):null})
      } else reply(ctl.signal.aborted?504:502,{error:ctl.signal.aborted?'timeout':'execution',session,account})
    } finally {busy=false;clearTimeout(timer)}
  })
}

async function main() {
  const [action='status',...args]=process.argv.slice(2)
  const secret=key()
  if(action==='serve') {
    const svc=server(secret)
    svc.on('error',e=>{console.error(e.code);process.exitCode=1})
    svc.listen(port,'127.0.0.1')
    return
  }
  if(!['status','quota','ask'].includes(action)) throw Error('codex-relay status | quota | ask [text]')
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
  if(action==='status') return console.log(JSON.stringify(state))
  const opts={headers}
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

