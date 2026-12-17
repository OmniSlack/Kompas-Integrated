import {test} from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import {cycle,last} from './cycle.mjs'
import {inspect} from './gate.mjs'
import {example} from '../kompas.mjs'
import {start} from './server.mjs'

test('Stop handler binds to the button, not an SVG with the same id',()=>{
  const html=fs.readFileSync(new URL('./index.html',import.meta.url),'utf8')
  const ids=[...html.matchAll(/\bid="([^"]+)"/g)].map(m=>m[1])
  assert.equal(new Set(ids).size,ids.length)
  assert.match(html,/<button\b[^>]*id="stop"/)
  for(const [,id] of html.matchAll(/<use href="#([^"]+)"/g))assert.ok(html.includes('<symbol id="'+id+'"'))
})

const tmp=t=>{
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'omni-review-'))
  t.after(()=>{if(path.dirname(dir)===os.tmpdir()&&path.basename(dir).startsWith('omni-review-'))fs.rmSync(dir,{recursive:true})})
  return dir
}
const good=async()=>({status:'REVIEW_ONLY',action:'CLOSED',observer:true,navigator:'preview',pilot:{technical:'PASS',production:'HOLD',quote:'reference'},sourceSha256:'test',assessmentSha256:'fixed'})
test('pre-commit, reload, drift and no retry',async t=>{
  const dir=tmp(t)
  assert.equal(last(dir).state,'EMPTY')
  const first=await cycle(dir,()=>{assert.equal(last(dir).state,'UNKNOWN');return good()})
  assert.equal(first.state,'MATCH')
  const next=await cycle(dir,async()=>({...await good(),sourceSha256:'changed'}))
  assert.equal(next.prior,first.id)
  assert.deepEqual(next.changed,['reference'])
  assert.equal((await cycle(dir,async()=>assert.fail())).state,'HOLD')
})
test('unresolved run remains UNKNOWN; corrupt log is not overwritten',async t=>{
  const dir=tmp(t)
  await assert.rejects(cycle(dir,async()=>{throw Error('interrupted')}))
  assert.equal((await cycle(dir,async()=>assert.fail())).state,'UNKNOWN')
  fs.appendFileSync(path.join(dir,'journal.jsonl'),'incomplete')
  assert.throws(()=>last(dir))
  await assert.rejects(cycle(dir,good))
})
test('parallel replay cannot silently append a duplicate',async t=>{
  const dir=tmp(t)
  const both=await Promise.all([cycle(dir,good),cycle(dir,good)])
  assert.deepEqual(both.map(x=>x.state),['MATCH','UNKNOWN'])
  assert.equal(last(dir).runs,1)
})
test('browser API to actual Core, Observer, R4, Python; no production action',async t=>{
  const svc=await start()
  t.after(()=>svc.close())
  const {origin,hash}=new URL(svc.url)
  const headers={'X-Kompas-Session':hash.slice(1),Origin:origin,'Content-Type':'application/json'}
  const call=async(path,data)=>{const res=await fetch(origin+path,{headers,method:data?'POST':'GET',body:JSON.stringify(data)});assert.equal(res.status,200);return res.json()}
  const template=await call('/pilot-template')
  assert.equal((await call('/review',{...template,...example})).status,'REVIEW_ONLY')
  const q={...template,condition:'ready',checked:true}
  assert.equal((await call('/pilot',{...q,action:'publish'})).status,'STOP')
  const result=await call('/pilot',q)
  assert.equal(result.pilot.technical,'PASS')
  assert.equal(result.pilot.production,'HOLD')
  assert.equal(result.action,'CLOSED')
  assert.equal(result.observer,true)
  assert.equal(result.navigator,'preview')
})
