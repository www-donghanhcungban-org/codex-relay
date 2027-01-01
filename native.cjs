const {spawn}=require('node:child_process')
const {randomUUID}=require('node:crypto')
const path=require('node:path')
const {watch,relay}=require('./monitor.cjs')

module.exports=async function launch({program,args,env,names,activate}) {
  const expected=process.env.CODEX_RELAY_EXPECT
  const previous=process.env.CODEX_RELAY_HISTORY
  const session=process.env.CODEX_RELAY_TRANSFER||'cli-'+randomUUID()
  for(const key of ['EXPECT','TRANSFER','HISTORY']) delete process.env['CODEX_RELAY_'+key]
  const call=action=>relay(action,session)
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
  let monitor
  try {
    if(!names().includes(lease.account)) throw Error('Unknown profile')
    if(expected && expected!==lease.account) throw Error('Unexpected relay account: '+lease.account)
    activate(lease.account)
    console.error('Codex Relay: '+lease.account)
    process.on('SIGINT',keepAlive)
    return await new Promise((resolve,reject)=>{
      const settings=env(lease.account)
      const start=Date.now()
      const child=spawn(program,args,{env:settings,stdio:'inherit'})
      const flags=args.slice(process.platform==='linux'?2:3)
      const cd=flags.findIndex(x=>x==='-C'||x==='--cd')
      const cwd=path.resolve((cd>=0?flags[cd+1]:flags.find(x=>x.startsWith('--cd='))?.slice(5))||'.')
      if(process.stdin.isTTY && settings.CODEX_RELAY_AUTO!=='0' &&
         !flags.some(x=>['exec','e','review','resume','fork','--remote','--cloud'].includes(x))) {
        monitor=watch({home:settings.CODEX_HOME,cwd,start,account:lease.account,previous})
      }
      child.once('error',reject)
      child.once('exit',code=>resolve(code??1))
    })
  } finally {
    monitor?.stop()
    process.off('SIGINT',keepAlive)
    clearInterval(timer)
    await call('release').catch(()=>console.error('Relay lease expires after 30 min'))
  }
}
