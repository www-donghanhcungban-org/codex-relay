import {test} from 'node:test'
import assert from 'node:assert/strict'
import {scheduler,plan} from './stagger.js'
import fs from 'node:fs'
import path from 'node:path'
import os from 'node:os'

const start=1800000000
const row=(name,left=100,reset=start+18000)=>({name,hour:{left,reset},week:{left:50,reset:start+604800}})
function fixture(t,rows) {
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'relay-stagger-'))
  t.after(()=>fs.rmSync(dir,{recursive:true,force:true}))
  let now=start
  const sent=[]
  const options={clock:()=>now,check:async()=>({rows}),execute:async name=>sent.push([name,now])}
  return {build:()=>scheduler(dir,options),sent,advance:s=>now+=s,options}
}

test('stagger starts disabled and keeps the 15 minute gap across restarts',async t=>{
  const f=fixture(t,[row('a'),row('b'),row('c')])
  const s=f.build()
  await s.tick()
  assert.equal(f.sent.length,0)
  s.command('on')
  await Promise.all([s.tick(),s.tick()])
  assert.deepEqual(f.sent,[['a',start]])
  f.advance(899)
  const resumed=f.build()
  await resumed.tick()
  assert.equal(f.sent.length,1)
  f.advance(1)
  await resumed.tick()
  assert.deepEqual(f.sent.at(-1),['b',start+900])
  resumed.command('off')
  f.advance(900)
  await resumed.tick()
  assert.equal(f.sent.length,2)
})
test('waiting for 5h or weekly reset never blocks other ready accounts',()=>{
  const a=row('a',0,start+1800)
  const b=row('b')
  b.week.left=0
  const c=row('c',85,start+18000-120)
  const planRows=plan([a,b,c,row('d'),{name:'bad',error:'timeout'}],{},start)
  assert.deepEqual(planRows.map(r=>[r.name,r.at-start]),[['d',780],['a',1800],['c',17880],['b',604800]])
})
test('a reset is checked again before a request is sent',async t=>{
  const a=row('a',0,start+120)
  const f=fixture(t,[a])
  const s=f.build()
  s.command('on')
  await s.tick()
  f.advance(120)
  a.hour={left:91,reset:start+18120}
  await s.tick()
  assert.equal(f.sent.length,0)
  f.advance(18000)
  a.hour={left:100,reset:start+36120}
  await s.tick()
  assert.equal(f.sent.length,1)
})
test('blocked, unreadable and cached empty profiles do not trigger a request',async t=>{
  const f=fixture(t,[{...row('a'),blocked:true,retryAt:start+60},{...row('b',0),cached:true},{name:'c',error:'timeout'}])
  const s=f.build()
  s.command('on')
  await s.tick()
  assert.equal(f.sent.length,0)
})
test('uncertain execution cannot immediately duplicate a billed request',async t=>{
  const f=fixture(t,[row('a')])
  let attempts=0
  f.options.execute=async()=>{attempts++;throw Error('execution')}
  const s=f.build()
  s.command('on')
  await s.tick()
  f.advance(910)
  await f.build().tick()
  assert.equal(attempts,1)
})
