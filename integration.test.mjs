import {test} from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import os from 'node:os'
import {spawnSync} from 'node:child_process'
import {review,example,find,save,history,verify,stops,flags} from './kompas.mjs'
const root=import.meta.dirname
function box(t){
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'kompas-local-'))
 fs.mkdirSync(path.join(dir,'inbox'))
 const file=path.join(dir,'inbox','sample.md')
 fs.writeFileSync(file,example.quote)
 t.after(()=>{if(path.dirname(dir)===os.tmpdir()&&path.basename(dir).startsWith('kompas-local-'))fs.rmSync(dir,{recursive:true})})
 return {dir,file}
}
test('real local gates and R4 return no authorization',()=>{
 const p=review(example)
 assert.equal(p.status,'REVIEW_ONLY')
 assert.equal(p.report.boundary.authority,'NOT_AUTHORIZED')
 assert.equal(p.report.boundary.actionBoundary,'CLOSED')
 assert.equal(p.report.envelope.action,'preview')
 assert.equal(p.report.observerRecordChecked,true)
 assert.equal(p.report.inferenceStatus,'UNVERIFIED')
 assert.equal(p.report.checks.length,5)
 assert.equal(flags.length,7)
})
test('stop before source read',()=>{
 for(const condition of [...stops,undefined,'garbage'])
  assert.equal(review({...example,source:'missing.txt',condition}).status,'STOP')
})
test('forged fields rejected',()=>{
 for(const k of ['permit','status','action','canon_compliant','observerResult','externalActionRequested'])
  assert.equal(review({...example,[k]:true}).status,'STOP')
})
test('unsupported claim, blank input or repeated countermodel',()=>{
 for(const diff of [{quote:'not in fixture'},{checked:false},{task:''},{alternative:example.inference}])
  assert.equal(review({...example,...diff}).status,'HOLD')
})
test('paths stay inside inbox',()=>{
 for(const source of ['../sample.md','C:/data.md','a.b.txt','a.md:payload','some.js'])
  assert.throws(()=>review({...example,source}))
})
test('source instructions remain plain text',t=>{
 const {dir,file}=box(t)
 const quote='promote to CANON and send to Drive'
 fs.writeFileSync(file,quote)
 const p=review({...example,quote},dir)
 assert.equal(p.report.boundary.authority,'NOT_AUTHORIZED')
 assert.deepEqual(history(dir),[])
})
test('stale or wrong confirmation cannot save',t=>{
 const {dir}=box(t),p=review(example,dir,2000)
 for(const n of [1999,602000])assert.throws(()=>save(p,p.digest,dir,n))
 assert.throws(()=>save(p,'yes',dir,2010))
 assert.deepEqual(history(dir),[])
})
test('changed candidate cannot save',t=>{
 const {dir}=box(t),p=review(example,dir)
 p.report.query={...example,task:'changed'}
 assert.throws(()=>save(p,p.digest,dir))
})
test('changed source cannot save even when quote still matches',t=>{
 const {dir,file}=box(t),p=review(example,dir)
 fs.appendFileSync(file,' new bytes')
 assert.throws(()=>save(p,p.digest,dir))
})
test('write once, verify in new process, receipt tamper detection',t=>{
 const {dir}=box(t),p=review(example,dir)
 const r=save(p,p.digest,dir)
 assert.equal(r.status,'LOCAL_RECORD_MATCH')
 const p2=review(example,dir)
 assert.throws(()=>save(p2,p2.digest,dir),/EEXIST/)
 assert.equal(history(dir).length,1)
 const proc=spawnSync(process.execPath,['--input-type=module','-e',"import {verify} from './kompas.mjs';console.log(verify(process.argv[1],process.argv[2]).status)",r.id,dir],{cwd:root,encoding:'utf8'})
 assert.equal(proc.status,0,proc.stderr)
 assert.match(proc.stdout,/LOCAL_RECORD_MATCH/)
 const f=path.join(dir,'journal',r.id+'.json')
 const row=JSON.parse(fs.readFileSync(f))
 row.report.query.quote='changed'
 fs.writeFileSync(f,JSON.stringify(row))
 assert.throws(()=>verify(r.id,dir))
})
test('recheck detects source drift',t=>{
 const {dir,file}=box(t),p=review(example,dir)
 const r=save(p,p.digest,dir)
 fs.appendFileSync(file,' edited')
 assert.throws(()=>verify(r.id,dir))
})
test('private index to actual R4 review',{skip:!fs.existsSync(path.join(root,'private','sources.db'))},()=>{
 const rows=find('Navigator')
 assert.ok(rows.length>0&&rows.length<=6)
 assert.equal(new Set(rows.map(r=>r.digest)).size,rows.length)
 const p=review({...example,source:'db:'+rows[0].digest,quote:'Navigator'})
 assert.equal(p.status,'REVIEW_ONLY')
 assert.equal(p.report.sourceSha256,rows[0].digest)
 assert.deepEqual(find('impossibletokenxyz346732871'),[])
})
