import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import {once} from 'node:events'
import {server} from './relay.js'
import {route,assignments} from './sessions.js'
import {parseQuota,pick,retryAt} from './codex.js'

const row=(name,h,w)=>({name,hour:{left:h,reset:500},week:{left:w,reset:1000}})
const b=row('b',90,90)
test('new session ranks both windows',()=>{
  assert.equal(pick([row('a',100,1),b],'a').name,'b')
})
test('keep active on tie',()=>assert.equal(pick([b,row('a',90,90)],'a').name,'a'))
test('pin until empty even with 1 percent remaining',()=>{
  assert.equal(route([row('a',1,1),b],'a').account,'a')
})
for(const [h,w] of [[0,12],[10,0],[0,0]]) test('release at '+h+'/'+w,()=>{
  assert.equal(route([row('a',h,w),b],'a').account,'b')
})
test('unknown or unavailable pin never falls through',()=>{
  for(const rows of [[b],[{name:'a',error:'timeout'},b],[{...row('a',10,10),blocked:true},b]])
    assert.ok(route(rows,'a').error)
})
test('no capacity waits for both windows',()=>{
  assert.equal(route([row('a',0,0)],'a').status,429)
  assert.equal(retryAt([row('a',0,0)]),1000)
})
test('invalid snapshots are rejected',()=>{
  assert.throws(()=>parseQuota('a',{rateLimits:{primary:{usedPercent:101,windowDurationMins:300}}}))
})
test('HTTP authentication, independent pins, persistence and no replay',async t=>{
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'relay-test-'))
  let rows=[row('a',100,100),b]
  let calls=0
  const svc=server('test',async()=>({rows}),async(name,input)=>{
    calls++
    if(input==='fail') throw Error('limit')
    return 'ok'
  },assignments(dir))
  svc.listen(0,'127.0.0.1')
  await once(svc,'listening')
  t.after(()=>{svc.close();fs.rmSync(dir,{recursive:true,force:true})})
  const ask=(session,input='ok',token='test')=>fetch('http://127.0.0.1:'+svc.address().port+'/ask',{
    method:'POST',headers:{authorization:'Bearer '+token},body:JSON.stringify({session,input})
  }).then(r=>r.json())
  assert.equal((await ask('s','ok','bad')).error,'unauthorized')
  assert.equal((await ask('../')).error,'session')
  assert.equal((await ask('s')).account,'a')
  rows=[row('a',1,1),b]
  assert.equal((await ask('t')).account,'b')
  assert.equal((await ask('s','fail')).error,'limit')
  assert.equal(calls,3)
  assert.equal(assignments(dir).get('s'),'a')
  rows=[row('a',0,1),b]
  assert.equal((await ask('s')).switched,true)
  assert.equal(assignments(dir).get('s'),'b')
})
test('five concurrent requests use four profiles and share only the strongest',async t=>{
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'relay-five-'))
  const rows=[row('one',60,70),row('two',40,30),row('four',100,89),row('five',10,99),row('empty',0,100)]
  const used=[]
  let unlock
  const gate=new Promise(resolve=>{unlock=resolve})
  const svc=server('test',async()=>({rows}),async(account)=>{
    used.push(account)
    if(used.length===5) unlock()
    await gate
    return 'ok'
  },assignments(dir))
  svc.listen(0,'127.0.0.1')
  await once(svc,'listening')
  const timer=setTimeout(unlock,2000)
  t.after(()=>{clearTimeout(timer);svc.close();fs.rmSync(dir,{recursive:true,force:true})})
  const send=(session,endpoint='ask')=>fetch('http://127.0.0.1:'+svc.address().port+'/'+endpoint,{
    method:'POST',headers:{authorization:'Bearer test'},body:JSON.stringify({session,input:'ok'})
  }).then(r=>r.json())
  const replies=await Promise.all([1,2,3,4,5].map(n=>send('s'+n)))
  assert.deepEqual(used,['four','one','two','five','four'])
  assert.equal(replies.filter(r=>r.account==='four').length,2)
  await send(replies.find(r=>r.account==='two').session,'release')
  assert.equal((await send('s6','lease')).account,'two')
})
import {quotaCache} from './cache.js'
test('restart skips exhausted profiles until both resets, fresh check at boundary',async t=>{
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'relay-cache-'))
  t.after(()=>fs.rmSync(dir,{recursive:true,force:true}))
  let now=100,calls=0
  const query=async name=>{calls++;return row(name,0,0)}
  const read=()=>quotaCache(dir,()=>now)('a',query)
  assert.equal((await read()).retryAt,1000)
  for(now of [101,500,999]) assert.equal((await read()).cached,true)
  assert.equal(calls,1)
  now=1000
  await read()
  assert.equal(calls,2)
})
test('cache is independent for each profile and does not block a healthy one',async t=>{
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'relay-cache-'))
  t.after(()=>fs.rmSync(dir,{recursive:true,force:true}))
  const check=quotaCache(dir,()=>10)
  const calls=[]
  const query=async name=>{calls.push(name);return row(name,name==='a'?0:20,80)}
  for(const name of ['a','b','a','b']) await check(name,query)
  assert.deepEqual(calls,['a','b','b'])
})
import {report} from './report.js'
test('offline report counts active sessions and distinguishes stale resets',t=>{
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'relay-count-'))
  t.after(()=>fs.rmSync(dir,{recursive:true,force:true}))
  const pins=assignments(dir)
  pins.set('first','default')
  pins.set('second','default')
  const data=[{...row('default',0,20),retryAt:500,checkedAt:200}]
  const current=report(data,pins.counts(),250)[0]
  assert.equal(current['Phiên'],2)
  assert.match(current['Trạng thái'],/^Chờ/)
  pins.release('second')
  assert.equal(pins.counts().get('default'),1)
  assert.equal(report(data,pins.counts(),501)[0]['Trạng thái'],'Cần cập nhật')
})

import handoff from './handoff.cjs'
test('handoff only reads the latest failed CLI turn and conversation text',t=>{
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'handoff-'))
  t.after(()=>fs.rmSync(dir,{recursive:true,force:true}))
  const file=path.join(dir,'session.jsonl')
  const write=(type,payload)=>fs.appendFileSync(file,JSON.stringify({type,payload})+'\n')
  write('session_meta',{cwd:dir,source:'cli',id:'01a2b4fc-656b-7e63-9c71-c13af8a475e2'})
  for(const role of ['user','developer','assistant']) write('response_item',{type:'message',role,content:[{text:role}]})
  write('response_item',{type:'function_call_output',output:'private'})
  write('event_msg',{type:'task_complete',error:{codex_error_info:'usage_limit_exceeded'}})
  write('event_msg',{type:'item_completed'})
  assert.deepEqual(handoff.transcript(handoff.readFailure(file).lines),[{role:'user',text:'user'},{role:'assistant',text:'assistant'}])
  write('event_msg',{type:'task_started'})
  assert.equal(handoff.readFailure(file),undefined)
})

import monitor from './monitor.cjs'
function scenario(t) {
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'relay-auto-'))
  t.after(()=>fs.rmSync(dir,{recursive:true,force:true}))
  const date=new Date()
  const folder=path.join(dir,'sessions',date.getFullYear()+'',String(date.getMonth()+1).padStart(2,'0'),String(date.getDate()).padStart(2,'0'))
  fs.mkdirSync(folder,{recursive:true})
  const file=path.join(folder,'rollout-test.jsonl')
  const write=(type,payload)=>fs.appendFileSync(file,JSON.stringify({type,payload})+'\n')
  write('session_meta',{timestamp:date.toISOString(),cwd:dir,id:'01a2b4fc-656b-7e63-9c71-c13af8a475e2',source:'cli'})
  write('response_item',{type:'message',role:'user',content:[{text:'tiếp tục'}]})
  const fail=(code='usage_limit_exceeded')=>write('event_msg',{type:'task_complete',turn_id:'01a2b539-a858-7282-ae37-55cf5a576bae',error:{codex_error_info:code}})
  const tabs=[],calls=[]
  const opts={dir,file,account:'a',call:async(action,id)=>{calls.push([action,id]);return {account:'b'}},open:(...args)=>tabs.push(args)}
  return {dir,file,write,fail,tabs,calls,opts}
}
test('quota handoff keeps the cwd, lease and previous conversation exactly once',async t=>{
  const {dir,file,fail,tabs,calls,opts}=scenario(t)
  assert.deepEqual(monitor.discover(dir,dir,Date.now()-2000),[file])
  assert.deepEqual(monitor.discover(dir,os.tmpdir(),Date.now()-2000),[])
  opts.previous=path.join(dir,'prior.json')
  fs.writeFileSync(opts.previous,JSON.stringify([{role:'user',text:'prior'}]))
  fail()
  await Promise.all([monitor.transfer(opts),monitor.transfer(opts)])
  assert.equal(tabs.length,1)
  const [cwd,account,history,session]=tabs[0]
  assert.equal(cwd,dir)
  assert.equal(account,'b')
  assert.equal(session,calls[0][1])
  assert.deepEqual(JSON.parse(fs.readFileSync(history)).map(m=>m.text),['prior','tiếp tục'])
  assert.equal(calls.filter(([act])=>act==='release').length,1)
})
test('monitor ignores ordinary failures, retries capacity and stops on handoff',async t=>{
  const {file,fail,tabs,calls,opts}=scenario(t)
  const w=monitor.watch({file,interval:60000,run:()=>monitor.transfer(opts)})
  t.after(w.stop)
  fail('network_error')
  await w.tick()
  assert.equal(calls.length,0)
  fail()
  assert.equal(await monitor.transfer({...opts,call:async()=>({account:'a'})}),'retry')
  await assert.rejects(monitor.transfer({...opts,call:async()=>{throw Error('no_capacity')}}))
  assert.equal(tabs.length,0)
  await w.tick()
  await w.tick()
  assert.equal(tabs.length,1)
})
test('new user turn during lease cancels automatic continuation',async t=>{
  const {write,fail,tabs,opts}=scenario(t)
  fail()
  opts.call=async action=>{
    if(action==='lease') write('event_msg',{type:'task_started'})
    return {account:'b'}
  }
  assert.equal(await monitor.transfer(opts),'idle')
  assert.equal(tabs.length,0)
})
test('failed terminal launch releases the reservation and can retry',async t=>{
  const {fail,opts,tabs,calls}=scenario(t)
  fail()
  await assert.rejects(monitor.transfer({...opts,open:()=>{throw Error('wt')}}))
  assert.equal(calls.at(-1)[0],'release')
  await monitor.transfer(opts)
  assert.equal(tabs.length,1)
})

import {groupProfiles} from './codex.js'
test('handoff avoids the failed identity even before quota catches up',()=>{
  const rows=groupProfiles([row('a',99,99),row('alias',100,100),b],n=>n==='b'?2:1)
  assert.equal(route(rows,null,'a',new Set(),'a').account,'b')
  assert.equal(route(rows,null,'a',new Set(['alias'])).account,'b')
  rows[0].week.left=0
  assert.equal(route(rows,'a','alias').account,'b')
  assert.equal(route(rows.slice(0,2),'a','alias').error,'no_capacity')
})
test('fresh read replaces a stale weekly limit before reset',async t=>{
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'relay-refresh-'))
  t.after(()=>fs.rmSync(dir,{recursive:true,force:true}))
  const check=quotaCache(dir,()=>100)
  await check('a',async()=>row('a',5,0))
  const result=await check('a',async()=>row('a',99,99),{fresh:true})
  assert.equal(result.retryAt,null)
  assert.equal(result.week.left,99)
})
