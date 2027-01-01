const fs=require('node:fs')
const path=require('node:path')
const os=require('node:os')
const {promisify}=require('node:util')
const invoke=promisify(require('node:child_process').execFile)
const {randomUUID}=require('node:crypto')
const {readFailure,transcript,openTab}=require('./handoff.cjs')
const root=path.join(os.homedir(),'.codex-relay','handoffs')

async function relay(action,session,failed) {
  const linux=process.platform==='linux'
  const script=path.join(__dirname,'relay.js')
  const file=linux?(await invoke('/usr/bin/wslpath',['-w',script])).stdout.trim():script
  const {stdout}=await invoke(linux?'node.exe':process.execPath,[file,action,session,...(failed?[failed]:[])],
    {windowsHide:true,timeout:24000})
  return JSON.parse(stdout)
}

function folder(home,date) {
  return path.join(home,'sessions',String(date.getFullYear()),
    String(date.getMonth()+1).padStart(2,'0'),String(date.getDate()).padStart(2,'0'))
}

function discover(home,cwd,start) {
  const matches=[]
  for(const dir of new Set([folder(home,new Date(start)),folder(home,new Date())])) {
    if(!fs.existsSync(dir)) continue
    for(const name of fs.readdirSync(dir)) {
      if(!/^rollout-.*\.jsonl$/.test(name)) continue
      const file=path.join(dir,name)
      if(fs.statSync(file).birthtimeMs<start-1000) continue
      const fd=fs.openSync(file,'r')
      try {
        const buf=Buffer.alloc(8192)
        const head=buf.toString('utf8',0,fs.readSync(fd,buf))
        const field=k=>JSON.parse(head.match(new RegExp('"'+k+'"\\s*:\\s*("(?:[^"\\\\]|\\\\.)*")'))?.[1]??'null')
        if(field('source')!=='cli'||!field('cwd')||path.relative(cwd,field('cwd'))!=='') continue
        if(!(Date.parse(field('timestamp'))>=start-1000)) continue
        matches.push(file)
      } finally {fs.closeSync(fd)}
    }
  }
  return matches.sort()
}

async function transfer({file,account,previous,dir=root,call=relay,open=openTab,alive=()=>true}) {
  const failed=readFailure(file)
  if(!failed||!failed.turn||!/^[a-f0-9-]{36}$/.test(failed.turn)) return 'idle'
  const {meta,turn}=failed
  const session='cli-'+randomUUID()
  fs.mkdirSync(dir,{recursive:true,mode:0o700})
  const target=path.join(dir,meta.id+'-'+turn+'.json')
  if(fs.existsSync(target)) return 'done'
  let sent=false
  try {
    const lease=await call('lease',session,account)
    if(!lease.account) return 'retry'
    // Only reuse the failed profile after a confirmed quota reset.
    if(lease.account===account) {
      const state=await call('quota',session)
      const row=state?.rows?.find(r=>r.name===account)
      if(!row||row.error||row.blocked||!(row.hour.left>0&&row.week.left>0)) return 'retry'
      const last=failed.lines.findLast(line=>line.includes('"usage_limit_exceeded"'))
      const at=Date.parse(JSON.parse(last).timestamp)/1000
      const windows=failed.lines.filter(l=>l.includes('"rate_limits"')).reverse()
        .map(l=>JSON.parse(l).payload?.rate_limits).find(r=>r?.primary||r?.secondary)
      if(![windows?.primary,windows?.secondary].some(w=>w?.resets_at>at&&w.resets_at<=row.checkedAt)) return 'retry'
    }
    const current=readFailure(file)
    if(!alive()||current?.turn!==turn) return 'idle'
    const messages=transcript(current.lines)
    if(!messages.some(m=>m.role==='user')) return 'idle'
    const history=previous?JSON.parse(fs.readFileSync(previous,'utf8')):[]
    const data=JSON.stringify([...history,...messages],null,2)
    try {fs.writeFileSync(target,data,{flag:'wx',mode:0o600})}
    catch(e) {if(e.code==='EEXIST') return 'done'; throw e}
    try {
      open(meta.cwd,lease.account,target,session)
      sent=true
      return 'done'
    } catch(e) {fs.unlinkSync(target);throw e}
  } finally {
    if(!sent) await call('release',session).catch(()=>{})
  }
}

function watch({home,cwd,start=Date.now(),file,account,previous,pid,interval=4000,run=transfer}) {
  let stopped=false,busy=false,stamp='',next=0
  function stop(){stopped=true;clearInterval(timer)}
  function alive(){
    if(stopped) return false
    if(pid) try{process.kill(pid,0)}catch{return false}
    return true
  }
  async function tick(){
    if(!alive()) return stop()
    if(busy||Date.now()<next) return
    busy=true
    try {
      if(!file) {
        const matches=discover(home,cwd,start)
        if(matches.length===1) file=matches[0]
        if(!file) return
      }
      const stat=fs.statSync(file)
      const key=stat.size+'-'+stat.mtimeMs
      if(stamp===key) return
      const fd=fs.openSync(file,'r')
      const tail=Buffer.alloc(Math.min(stat.size,65536))
      try {fs.readSync(fd,tail,0,tail.length,stat.size-tail.length)} finally {fs.closeSync(fd)}
      if(!/"codex_error_info"\s*:\s*"usage_limit_exceeded"/.test(tail.toString())) {stamp=key;return}
      const result=await run({file,account,previous,alive})
      if(result==='done') return stop()
      if(result==='retry') next=Date.now()+30000
      else stamp=key
    } catch(e) {
      next=Date.now()+30000
      if(!e.stdout?.includes('no_capacity')) console.error('Codex Relay handoff:',e.code||e.name)
    } finally {busy=false}
  }
  const timer=setInterval(tick,interval)
  return {stop,tick}
}
module.exports={watch,discover,relay,transfer}
if(require.main===module) {
  const [account,pid,file,previous]=process.argv.slice(2)
  if(!Number(pid)||!fs.existsSync(file)) throw Error('Invalid process or rollout')
  watch({account,pid:Number(pid),file,previous})
}
