import {quotaCache,resumeTime} from './cache.js'
import fs from 'node:fs'
import path from 'node:path'
import os from 'node:os'
import {spawn} from 'node:child_process'
import {createInterface} from 'node:readline'

const root = path.join(os.homedir(), '.codex-account')
const profiles = path.join(root,'profiles')
const home = name => name === 'default' ? path.join(os.homedir(),'.codex') : path.join(profiles,name)
function binary() {
  if (process.env.CODEX_RELAY_BIN) return process.env.CODEX_RELAY_BIN
  const arch = process.arch === 'arm64' ? 'aarch64' : 'x86_64'
  return path.join(process.env.APPDATA,'npm/node_modules/@openai/codex/node_modules/@openai',
    'codex-win32-'+process.arch,'vendor',arch+'-pc-windows-msvc/bin/codex.exe')
}

export function parseQuota(name, result) {
  const bucket = result.rateLimitsByLimitId?.codex ?? result.rateLimits
  if (!bucket || (bucket.limitId && bucket.limitId !== 'codex')) throw Error('bucket')
  const read = duration => {
    const w = [bucket.primary,bucket.secondary].find(v => v?.windowDurationMins === duration)
    if (!Number.isFinite(w?.usedPercent) || w.usedPercent<0 || w.usedPercent>100) throw Error('window')
    return {left:100-w.usedPercent, reset:Number.isInteger(w.resetsAt)?w.resetsAt:null}
  }
  return {name,hour:read(300),week:read(10080),blocked:!!bucket.rateLimitReachedType}
}

export function pick(rows,active) {
  const score = x => Math.min(x.hour.left,x.week.left)
  const sum = x => x.hour.left+x.week.left
  return rows.filter(x=>!x.error && !x.blocked && score(x)>0)
    .sort((a,b)=>score(b)-score(a)||sum(b)-sum(a)||Number(b.name===active)-Number(a.name===active))[0]
}

export function retryAt(rows) {
  const times=rows.map(row=>row.retryAt??resumeTime(row)).filter(t=>Number.isInteger(t)&&t>0)
  return times.length ? Math.min(...times) : null
}

function run(name,args,cwd) {
  const env={...process.env,CODEX_HOME:home(name)}
  for(const key of ['OPENAI_API_KEY','CODEX_API_KEY','CODEX_THREAD_ID','GH_TOKEN','GITHUB_TOKEN']) delete env[key]
  return spawn(binary(),['-c','cli_auth_credentials_store="file"',...args],
    {cwd,env,windowsHide:true,stdio:['pipe','pipe','pipe']})
}

function quota(name) {
  return new Promise(resolve=>{
    const child=run(name,['app-server'],os.tmpdir())
    const timer=setTimeout(()=>end({name,error:'timeout'}),12000)
    function end(value) {
      clearTimeout(timer)
      child.kill()
      resolve(value)
    }
    const fail=()=>end({name,error:'unavailable'})
    child.once('error',fail)
    child.once('close',fail)
    child.stdin.on('error',fail)
    child.stderr.resume()
    const send=obj=>child.stdin.write(JSON.stringify(obj)+'\n')
    createInterface({input:child.stdout}).on('line',line=>{
      try {
        const msg=JSON.parse(line)
        if(msg.id===0) {
          if(msg.error) return fail()
          send({method:'initialized',params:{}})
          send({id:1,method:'account/rateLimits/read'})
        } else if(msg.id===1) end(parseQuota(name,msg.result))
      } catch { fail() }
    })
    send({id:0,method:'initialize',params:{clientInfo:{name:'codex_relay',version:'1.0'}}})
  })
}

// Keep identifiers local. Only expose the first profile name of each group.
export function groupProfiles(rows,identity) {
  const groups=new Map()
  return rows.map(row=>{
    const id=identity(row.name)
    if(!id) return row
    if(!groups.has(id)) groups.set(id,row.name)
    return {...row,group:groups.get(id)}
  })
}

function identity(name) {
  try {
    const tokens=JSON.parse(fs.readFileSync(path.join(home(name),'auth.json'),'utf8')).tokens
    const claims=JSON.parse(Buffer.from(tokens.id_token.split('.')[1],'base64url'))
    if(tokens.account_id && claims.sub) return JSON.stringify([tokens.account_id,claims.sub])
  } catch {}
}

export async function snapshot() {
  const dirs=fs.existsSync(profiles)?fs.readdirSync(profiles,{withFileTypes:true}):[]
  const names=['default',...dirs.filter(d=>d.isDirectory() && /^[a-zA-Z0-9_-]{1,40}$/.test(d.name) && d.name!=='default').map(d=>d.name)]
  const cached=quotaCache(path.join(os.homedir(),'.codex-relay','quota'))
  const rows=groupProfiles(await Promise.all(names.map(name=>cached(name,quota,{fresh:true}))),identity)
  let active
  try { active=fs.readFileSync(path.join(root,'active'),'utf8').trim() } catch {}
  return {rows,selected:pick(rows,active)?.name??null,retryAt:retryAt(rows)}
}

export async function ask(name,input,model,signal) {
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'codex-relay-'))
  try {
    const output=path.join(dir,'reply.txt')
    const args=['exec','--ephemeral','--ignore-user-config','--ignore-rules','--no-read-memories',
      '--no-subagents','--skip-git-repo-check','--sandbox','read-only','-o',output]
    if (model) args.push('--model',model)
    const child=run(name,[...args,'-'],dir)
    let stderr=''
    child.stderr.on('data',data=>{stderr=(stderr+data).slice(-8192)})
    child.stdout.resume()
    child.stdin.on('error',()=>{})
    const stop=()=>child.kill()
    signal.addEventListener('abort',stop,{once:true})
    if(signal.aborted) stop()
    const code=await new Promise((resolve,reject)=>{
      child.once('error',reject)
      child.once('close',resolve)
      child.stdin.end(input)
    }).finally(()=>signal.removeEventListener('abort',stop))
    if(code!==0) throw Error(/usage limit|rate.limit|quota exceeded|429 Too Many/i.test(stderr)?'limit':'execution')
    return fs.readFileSync(output,'utf8').trim()
  } finally { fs.rmSync(dir,{recursive:true,force:true}) }
}
