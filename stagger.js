import fs from 'node:fs'
import path from 'node:path'
import {randomUUID} from 'node:crypto'
import {snapshot,ask} from './codex.js'

const gap=15*60
const windowSeconds=5*3600
const nowSeconds=()=>Math.floor(Date.now()/1000)
const time=t=>new Date(t*1000).toLocaleString('vi-VN',{timeZone:'Asia/Ho_Chi_Minh'})

// Once usage is visible, the server's reset takes precedence over estimates.
export function plan(rows,state,now) {
  let slot=Math.max(now,(state.lastAt??0)+gap)
  const due=[]
  for(const row of rows) {
    if(row.error||!row.hour||!row.week) continue
    const {name,hour,week}=row
    let at=now
    if(hour.left<100) {
      if(!hour.reset) continue
      at=Math.max(at,hour.reset)
      slot=Math.max(slot,hour.reset-windowSeconds+gap)
    } else {
      at=Math.max(at,state.profiles?.[name]?.until??0)
    }
    if(week.left===0) {
      if(!week.reset) continue
      at=Math.max(at,week.reset)
    }
    if(row.blocked||row.retryAt) at=Math.max(at,row.retryAt??now+60)
    due.push({name,at})
  }
  return due.sort((a,b)=>a.at-b.at||a.name.localeCompare(b.name)).map(({name,at})=>{
    const scheduled=Math.max(at,slot)
    slot=scheduled+gap
    return {name,at:scheduled}
  })
}

export function scheduler(dir,{check=snapshot,execute=ask,clock=nowSeconds}={}) {
  const enabled=path.join(dir,'stagger.enabled')
  const file=path.join(dir,'stagger.json')
  const active=()=>fs.existsSync(enabled)
  const read=()=>fs.existsSync(file)?JSON.parse(fs.readFileSync(file,'utf8')):{profiles:{}}
  function save(state) {
    const tmp=file+'.'+randomUUID()
    fs.writeFileSync(tmp,JSON.stringify(state,null,2),{mode:0o600})
    fs.renameSync(tmp,file)
  }
  let busy=false,next=0
  async function tick() {
    if(busy) return
    if(!active()){next=0;return}
    if(clock()<next) return
    busy=true
    next=clock()+60
    try {
      const {rows}=await check()
      const state=read()
      const now=clock()
      const pending=plan(rows,state,now)
      const first=pending[0]
      next=Math.min(first?.at??now+300,now+(rows.some(r=>r.error)?300:3600))
      if(!first||first.at>now||!active()) return
      const row=rows.find(r=>r.name===first.name)
      if(row.blocked||row.hour.left!==100||row.week.left<=0||row.cached) {
        next=now+60
        return
      }
      // Reserve before dispatch so a restart cannot duplicate a possibly billed request.
      const item={at:now,until:now+windowSeconds,result:'pending'}
      state.profiles[row.name]=item
      state.lastAt=now
      save(state)
      try {
        await execute(row.name,'Reply only OK. Do not use tools.',undefined,AbortSignal.timeout(90000))
        item.result='sent'
      } catch(e) {
        item.result=e.message==='limit'?'limit':'failed'
      }
      save(state)
      next=clock()+15
    } finally {busy=false}
  }
  function command(action='status') {
    if(action==='on') fs.writeFileSync(enabled,'15\n',{mode:0o600})
    else if(action==='off') fs.rmSync(enabled,{force:true})
    else if(action!=='status') throw Error('codex-relay stagger on | off | status')
  }
  function report(rows) {
    const state=read()
    const schedule=plan(rows,state,clock())
    console.log('Kích hoạt khung 5h · '+(active()?'BẬT':'TẮT')+' · tối thiểu 15 phút · UTC+7')
    console.table(rows.map(r=>{
      const prev=state.profiles[r.name]
      const at=schedule.find(p=>p.name===r.name)?.at
      return {TK:r.name==='default'?'1':r.name.replace(/^account(?=\d+$)/,''),
        'Dự kiến sớm nhất':active()&&at?time(at):'-',
        'Lần thử gần nhất':prev?time(prev.at):'-','Kết quả':prev?.result??r.error??'-'}
    }))
  }
  function start() {
    const run=()=>tick().catch(e=>console.error('stagger',e.code||e.name))
    run()
    const timer=setInterval(run,10000)
    timer.unref()
    return timer
  }
  return {active,tick,command,report,start}
}
