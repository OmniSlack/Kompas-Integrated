import {test} from 'node:test'
import assert from 'node:assert/strict'
import {run,evaluate} from './check.mjs'
test('real synthetic replay through local review',()=>{
 const r=run()
 assert.equal(r.technical,'PASS')
 assert.equal(r.production,'HOLD')
 assert.equal(r.action,'CLOSED')
 assert.equal(r.semanticClaim,'UNVERIFIED')
 assert.equal(r.observer,true)
 assert.equal(r.navigator,'preview')
})
test('unsupported claim cannot open production',()=>{
 assert.throws(()=>evaluate({production:144000,state:'CLEAR'}),/Evidence mismatch/)
})
