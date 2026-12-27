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
