const {execFile,spawn}=require('node:child_process')
const {promisify}=require('node:util')
const {randomUUID}=require('node:crypto')
const path=require('node:path')
const invoke=promisify(execFile)

// Called by the existing account manager only for new interactive or exec sessions.
module.exports=async function launch({program,args,env,names,activate}) {
  const session='cli-'+randomUUID()
  const linux=process.platform==='linux'
  const script=path.join(__dirname,'relay.js')
  const file=linux?(await invoke('/usr/bin/wslpath',['-w',script])).stdout.trim():script
  const call=async action=>{
    const result=await invoke(linux?'node.exe':process.execPath,[file,action,session],
      {windowsHide:true,timeout:24000})
    return JSON.parse(result.stdout)
  }
  let lease
  try {
    lease=await call('lease')
  } catch(e) {
    let reason='unavailable'
    try {
      const data=JSON.parse(e.stdout)
      reason=data.error
      if(data.retryAt) reason+=' · '+new Date(data.retryAt*1000).toLocaleString('vi-VN')
    } catch {}
    throw Error('Codex Relay: '+reason+' (codex-relay quota)')
  }
  const timer=setInterval(()=>call('touch').catch(()=>console.error('Relay heartbeat failed')),300000)
  const keepAlive=()=>{}
  try {
    if(!names().includes(lease.account)) throw Error('Unknown profile')
    activate(lease.account)
    console.error('Codex Relay: '+lease.account)
    process.on('SIGINT',keepAlive)
    return await new Promise((resolve,reject)=>{
      const child=spawn(program,args,{env:env(lease.account),stdio:'inherit'})
      child.once('error',reject)
      child.once('exit',code=>resolve(code??1))
    })
  } finally {
    process.off('SIGINT',keepAlive)
    clearInterval(timer)
    await call('release').catch(()=>console.error('Relay lease expires after 30 min'))
  }
}
