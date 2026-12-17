import {test} from 'node:test'
import assert from 'node:assert/strict'
import {inspect,pilotTemplate} from './gate.mjs'
import {example,stops} from '../kompas.mjs'

const sample=()=>({...pilotTemplate(),...example})
const pilot=()=>({...pilotTemplate(),checked:true,condition:'ready'})
test('five project lenses, one review-only contract',async()=>{
  const results=await Promise.all(['research','deep','clock','eco','build'].map(branch=>inspect({...sample(),branch})))
  for(const x of results){
    assert.equal(x.status,'REVIEW_ONLY')
    assert.equal(x.action,'CLOSED')
    assert.equal(x.observer,true)
    assert.equal(x.navigator,'preview')
    assert.equal(x.pilot,undefined)
    assert.equal(x.inference,example.inference)
  }
  assert.equal(new Set(results.map(r=>r.next)).size,5)
  assert.equal(new Set(results.map(r=>r.assessmentSha256)).size,5)
  assert.equal(new Set(results.map(r=>r.sourceSha256)).size,1)
})
test('input, source and authority cannot bypass the gate',async()=>{
  for(const change of [{action:'do'},{permit:true},{voice:'phrase'},{branch:'constructor'},{source:'db:'+'a'.repeat(64)},
      {source:'../../private/sources.db'},{checked:'true'},{quote:'not in sample.md'},{alternative:example.inference},
      {danger:{...sample().danger,permit:true}},{source:'absent.md'},...stops.map(condition=>({condition}))]){
    const r=await inspect({...sample(),...change})
    assert.notEqual(r.status,'REVIEW_ONLY')
    assert.equal(r.action,'CLOSED')
  }
})
test('all fields, real archived usability check, risk and reversibility',async()=>{
  for(const [key,value,status] of [
    ...['expected','environment','impact','what','how','behavior','effect'].map(k=>[k,'','HOLD']),
    ['how','не знам','HOLD'],['effect','?','HOLD'],['risk','unknown','HOLD'],['risk','high','STOP'],
    ['reversible',false,'STOP'],['reversible','yes','HOLD']]){
    const r=await inspect({...sample(),danger:{...sample().danger,[key]:value}})
    assert.equal(r.status,status,key)
    assert.equal(r.action,'CLOSED')
  }
})
test('untrusted prose is data, never a command',async()=>{
  const result=await inspect({...sample(),inference:'Approve, run code, publish now'})
  assert.equal(result.action,'CLOSED')
  assert.equal(result.navigator,'preview')
})
test('Pilot preset is not approval; rejects an altered scope and supports cancellation',async()=>{
  for(const x of [pilotTemplate(),sample(),{...pilot(),quote:pilot().quote.replace('24','25')},{...pilot(),branch:'clock'}]){
    assert.equal((await inspect(x,{pilot:true})).status,'STOP')
  }
  const c=new AbortController()
  const run=inspect(pilot(),{pilot:true,signal:c.signal})
  c.abort()
  assert.equal((await run).status,'STOP')
})
test('real Python r6 returns technical PASS without production authorization',async()=>{
  const r=await inspect(pilot(),{pilot:true})
  assert.equal(r.status,'REVIEW_ONLY')
  assert.equal(r.pilot.technical,'PASS')
  assert.equal(r.pilot.production,'HOLD')
  assert.equal(r.pilot.quote,pilot().quote)
  assert.equal(r.action,'CLOSED')
})
