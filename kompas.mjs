import fs from 'node:fs'
import path from 'node:path'
import {createHash, randomUUID} from 'node:crypto'
import {DatabaseSync} from 'node:sqlite'
import {fileURLToPath} from 'node:url'
import {createInterface} from 'node:readline/promises'
import pilot from './pilot/evaluator.cjs'
import {evaluate} from './omni/src/core.js'
import {parseActionEnvelope, envelopeDigest} from './navigator/model.ts'

const home=path.dirname(fileURLToPath(import.meta.url))
const hash=s=>createHash('sha256').update(s).digest('hex')
const json=x=>JSON.stringify(x,null,2)+'\n'
const check=(v,msg)=>{if(!v)throw Error(msg)}
const plain=x=>typeof x==='string' && x.trim().length>0 && x.length<=2000
const clean=s=>s.replace(/[\x00-\x1f\x7f-\x9f\u202a-\u202e\u2066-\u2069]/g,' ')
const version='local-1'
const runtimeHash=hash(Buffer.concat(['kompas.mjs','pilot/evaluator.cjs','pilot/method.json','pilot/vendor/core.js','pilot/vendor/severity.js','pilot/vendor/observer.js','omni/src/core.js','navigator/model.ts'].map(n=>fs.readFileSync(path.join(home,n)))))
export const stops=['stop','pressure','unstable','lost_grip','overconfident','missing_context','missing_authority','irreversible','stable']
export const flags=['Гордост • Затворих ли вратите, защото имам отговор?','Алчност • Кое от всичко това наистина ми трябва?','Завист • Независимо ли стигнаха до един и същ отговор?','Гняв • Каква е цената, ако греша?','Похот • Това ли е най-удобният отговор?','Чревоугодие • Сред милиона истини къде е грешката, която значи нещо?','Леност • Защо спрях да проверявам?']
function folder(root,name,create=false){
 const dir=path.join(root,name)
 if(create && !fs.existsSync(dir))fs.mkdirSync(dir,{mode:0o700})
 const st=fs.lstatSync(dir)
 check(st.isDirectory()&&!st.isSymbolicLink(),'Unsafe directory')
 return dir
}
function read(f,max=2_000_000){
 const st=fs.lstatSync(f)
 check(st.isFile()&&!st.isSymbolicLink()&&st.size<=max,'Unsafe file or size')
 return fs.readFileSync(f)
}
function withIndex(root,fn){
 const file=path.join(folder(root,'private'),'sources.db')
 const expected=JSON.parse(read(path.join(root,'coverage.json'))).private_db_sha256
 check(hash(read(file,512_000_000))===expected,'Индексът е променен')
 const db=new DatabaseSync(file,{readOnly:true,enableDoubleQuotedStringLiterals:false})
 try{db.exec('PRAGMA trusted_schema = OFF; PRAGMA query_only = ON');return fn(db)}finally{db.close()}
}
export function find(query,root=home){
 check(plain(query)&&query.length<=120&&/[\p{L}\d]/u.test(query),'Нужна е кратка фраза')
 return withIndex(root,db=>db.prepare("SELECT i.digest,snippet(search,0,'[',']',' … ',24) AS excerpt,(SELECT count(*) FROM origins WHERE id=i.id) refs,(SELECT src FROM origins WHERE id=i.id LIMIT 1) origin FROM search JOIN items i ON i.id=search.rowid WHERE search MATCH ? ORDER BY rank LIMIT 6").all('"'+query.replaceAll('"','""')+'"').map(r=>({...r,excerpt:clean(r.excerpt).slice(0,480),origin:clean(r.origin)})))
}
function source(root,key){
 if(/^db:[a-f0-9]{64}$/.test(key)){
  return withIndex(root,db=>{
   const row=db.prepare('SELECT id,body,digest FROM items WHERE digest=?').get(key.slice(3))
   check(row&&hash(row.body)===row.digest,'Няма такъв източник или е променен')
   return {body:row.body,digest:row.digest,origins:db.prepare('SELECT src FROM origins WHERE id=? ORDER BY src').all(row.id).map(r=>r.src)}
  })
 }
 check(/^[\p{L}\p{N}_ -]{1,100}\.(txt|md)$/iu.test(key)&&!key.startsWith(' ')&&!/^(con|nul|prn|aux|com[0-9]|lpt[0-9])\s*\./i.test(key),'Само име на .md или .txt в inbox')
 const b=read(path.join(folder(root,'inbox'),key))
 return {body:new TextDecoder('utf-8',{fatal:true}).decode(b),digest:hash(b),origins:['inbox/'+key]}
}
export function review(q,root=home,now=Date.now()){
 if(!q||q.condition!=='ready')return {status:'STOP',reason:stops.includes(q?.condition)?q.condition:'unknown_condition'}
 const fields=['task','source','quote','inference','alternative','checked','condition']
 if(Object.keys(q).some(k=>!fields.includes(k)))return {status:'STOP',reason:'unsupported_or_action_field'}
 if(!['task','source','quote','inference','alternative'].every(k=>plain(q[k]))||q.checked!==true)
  return {status:'HOLD',reason:'missing_input_or_countercheck'}
 if(q.alternative.trim().toLowerCase()===q.inference.trim().toLowerCase())return {status:'HOLD',reason:'same_alternative'}
 const s=source(root,q.source)
 const offset=s.body.indexOf(q.quote)
 if(offset<0)return {status:'HOLD',reason:'quote_not_found'}
 const obs=pilot.evaluate({task:q.task,observation:q.quote,inference:q.inference,evidenceRef:q.source+'#'+s.digest,evidenceText:q.quote,counterexample:q.alternative,counterChecked:q.checked,externalActionRequested:false})
 // The only tested proposition is substring presence. No semantic verdict.
 const boundary=evaluate({content:q.quote,source:q.source,sourceType:'HISTORICAL_PROJECT_DATA',requestedOperation:'EVALUATE',scope:'LOCAL_TEXT_MATCH',target:s.digest,version,currentState:'RAW',observationStatus:'DIRECTLY_OBSERVED',modelA:'exact text occurs',modelB:'no exact text',baseline:'no match',distinguishingObservation:offset,observerResult:'SUPPORTED',support:[s.digest],alternatives:[q.alternative],unknowns:['interpretation','independent corroboration']})
 if(obs.decision!=='CLEAR'||!obs.observationVerification.valid||boundary.result!=='SUPPORTED'||boundary.authorityStatus!=='NOT_AUTHORIZED'||boundary.actionStatus!=='ACTION_BOUNDARY_CLOSED')return {status:obs.decision==='STOP'?'STOP':'HOLD',reason:'gate_check'}
 const intent=hash(JSON.stringify([q.task,q.source,s.digest,q.quote,q.inference,q.alternative,runtimeHash]))
 const env=parseActionEnvelope({proposalId:intent,action:'preview',object:q.task,target:'local-review',scope:['text-match'],version,dependencies:{source:s.digest,runtime:runtimeHash},expectedEffect:'Display only',constraints:['no execution','no promotion'],reversible:'REVERSIBLE',provenance:[q.source],unresolvedUncertainty:['truth of interpretation']})
 const report={version,intent,query:q,sourceSha256:s.digest,origins:s.origins,utf16Offset:offset,observed:'EXACT_TEXT_FOUND',inferenceStatus:'UNVERIFIED',countercheck:'OPERATOR_DECLARED',pilot:obs.decision,observerRecordChecked:obs.observationVerification.valid,method:obs.methodHash,evaluator:obs.evaluatorHash,checks:obs.checks.map(c=>[c.id,c.result]),boundary:boundary.gates,envelope:env,envelopeDigest:envelopeDigest(env),reviewedAt:now,expires:now+600000}
 return {status:'REVIEW_ONLY',report,digest:hash(json(report))}
}
function record(root,id){
 check(/^[0-9a-f]{64}$/.test(id),'Invalid ID')
 return path.join(folder(root,'journal'),id+'.json')
}
export function verify(id,root=home){
 const log=JSON.parse(read(record(root,id)))
 const r=log.report
 check(r.intent===id&&hash(json(r))===log.digest&&log.savedAt>=r.reviewedAt&&log.savedAt<r.expires,'Invalid receipt')
 check(hash(json([log.digest,log.savedAt]))===log.receipt,'Damaged receipt')
 check(envelopeDigest(parseActionEnvelope(r.envelope))===r.envelopeDigest,'Envelope mismatch')
 const fresh=review(r.query,root,r.reviewedAt)
 check(fresh.status==='REVIEW_ONLY'&&fresh.digest===log.digest,'Source or runtime changed')
 return {status:'LOCAL_RECORD_MATCH',id,digest:log.digest,savedAt:log.savedAt,task:r.query.task,quote:r.query.quote,inference:r.query.inference,alternative:r.query.alternative,action:'CLOSED'}
}
export function save(proposal,confirmation,root=home,now=Date.now()){
 check(proposal.status==='REVIEW_ONLY'&&proposal.digest===confirmation,'Wrong confirmation')
 const r=proposal.report
 check(now>=r.reviewedAt&&now<r.expires,'Stale review')
 const fresh=review(r.query,root,r.reviewedAt)
 check(fresh.status==='REVIEW_ONLY'&&fresh.digest===confirmation&&hash(json(r))===confirmation,'Source or report changed')
 const receipt=hash(json([confirmation,now]))
 const data=json({report:r,digest:confirmation,savedAt:now,receipt})
 const dir=folder(root,'journal',true)
 const tmp=path.join(dir,randomUUID()+'.pending')
 fs.writeFileSync(tmp,data,{flag:'wx',mode:0o600,flush:true})
 // Hard-link publication is atomic and refuses to replace an earlier record.
 try {fs.linkSync(tmp,record(root,r.intent))}finally{fs.unlinkSync(tmp)}
 return verify(r.intent,root)
}
export function history(root=home){
 if(!fs.existsSync(path.join(root,'journal')))return []
 return fs.readdirSync(folder(root,'journal')).filter(n=>/^[a-f0-9]{64}\.json$/.test(n)).map(n=>{
  const id=n.slice(0,64)
  try{const row=JSON.parse(read(record(root,id)));return {id,savedAt:row.savedAt,task:row.report.query.task,check:'NOT_RECHECKED'}}
  catch{return {id,check:'UNREADABLE'}}
 }).sort((a,b)=>b.savedAt-a.savedAt)
}
export const example={task:'Провери ограниченията на локалния пример',source:'sample.md',quote:'Записът не е разрешение за действие.',inference:'Примерът отделя архивирането от изпълнението.',alternative:'Възможно е правилото да е само описание.',checked:true,condition:'ready'}
const print=x=>console.log(json(x).replace(/[\u202a-\u202e\u2066-\u2069]/g,' '))
async function interactive(root){
 const rl=createInterface({input:process.stdin,output:process.stdout})
 const ask=async label=>{const s=await rl.question(label+' > ');if(['стоп','stop'].includes(s.trim().toLowerCase()))throw Error('STOP');return s}
 try{
  console.log('КОМПАС • локален преглед • „стоп“ прекратява във всеки въпрос')
  const cmd=await ask('1 Търси в паметта   2 Провери файл от inbox   3 История   4 Пример   5 Седем въпроса')
  if(cmd==='4'){
   const p=review(example,root)
   if(p.status!=='REVIEW_ONLY')return print(p)
   console.log('Намерен е точният текст:',example.quote,'\nCore:',p.report.pilot,'• Observer:',p.report.observerRecordChecked,'• Navigator:',p.report.envelope.action,'\nИзводът остава непроверен. Няма запис или външно действие.')
   return
  }
  if(cmd==='5')return console.log(flags.join('\n'))
  if(cmd==='3'){
   const rows=history(root).slice(0,12)
   rows.forEach((v,i)=>console.log(i+1,clean(String(v.task)),v.check))
   if(!rows.length)return console.log('Няма локални записи.')
   const n=await ask('Номер за повторна проверка или Enter за край')
   if(n)return print(verify(rows[Number(n)-1]?.id,root))
   return
  }
  if(!['1','2'].includes(cmd))return
  let key,matched
  if(cmd==='1'){
   if(!fs.existsSync(path.join(root,'private','sources.db')))return console.log('Тук няма личен индекс. Отвори оригиналната локална папка или избери 2 за свой файл.')
   const phrase=await ask('Дума или фраза')
   const rows=find(phrase,root)
   rows.forEach((r,i)=>console.log(i+1,r.origin,'• препратки',r.refs,'\n',r.excerpt))
   if(!rows.length)return console.log('Няма съвпадение.')
   const n=await ask('Номер за проверка или Enter за край')
   if(!n)return
   const row=rows[Number(n)-1]
   check(row,'Невалиден номер')
   key='db:'+row.digest
   const body=source(root,key).body
   const pos=body.toLowerCase().indexOf(phrase.toLowerCase())
   if(pos>=0){
    matched=body.slice(Math.max(0,pos-75),pos+phrase.length+110).trim()
    console.log('Точен откъс:',clean(matched))
   }
  }else key=await ask('Име на .md или .txt в inbox')
  if(await ask('При натиск, неясен контекст или достатъчна стабилност спри. Въведи „да“ за преглед')!=='да')return
  const q={condition:'ready',source:key,task:await ask('Задача'),quote:matched||await ask('Точен цитат'),inference:await ask('Тълкуване'),alternative:await ask('Друга възможност'),checked:await ask('Разгледа ли алтернативата? да/не')==='да'}
  const p=review(q,root)
  if(p.status!=='REVIEW_ONLY')return print(p)
  print({input:q,match:p.report.observed,source:p.report.sourceSha256,origins:p.report.origins,conclusion:'непроверен извод',action:'затворено',digest:p.digest})
  const token=p.digest.slice(0,12)
  if(await ask('Само за личен запис въведи '+token+' или Enter за край')===token)print(save(p,p.digest,root))
 }finally{rl.close()}
}
async function cli(args){
 const [cmd,arg]=args
 switch(cmd){
  case undefined:return interactive(home)
  case 'demo':return print(review(example))
  case 'flags':return print(flags)
  case 'find':return print(find(args.slice(1).join(' ')))
  case 'verify':return print(verify(arg))
  case 'history':return print(history())
  case 'review':{
   check(/^[A-Za-z0-9_-]+\.json$/.test(arg),'Use inbox/name.json')
   return print(review(JSON.parse(read(path.join(folder(home,'inbox'),arg),32000))))
  }
  default:throw Error('demo | find <phrase> | review <file.json> | flags | history | verify <id>')
 }
}
if(process.argv[1]&&path.resolve(process.argv[1])===fileURLToPath(import.meta.url)){
 cli(process.argv.slice(2)).catch(e=>{console.error('STOP:',clean(e.message).slice(0,220));process.exitCode=1})
}
