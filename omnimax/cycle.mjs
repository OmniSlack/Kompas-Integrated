import fs from 'node:fs'
import path from 'node:path'
import {createHash} from 'node:crypto'
import {Store} from '../pilot/store.cjs'
import {inspect,pilotTemplate} from './gate.mjs'

// A repeatability test of known r6 data. Not a forecast of the historical experiment.
const base = path.join(import.meta.dirname,'..','experience-r6')
const stamp = x=>createHash('sha256').update(JSON.stringify(x)).digest('hex')
const expected = {technical:'PASS',production:'HOLD',action:'CLOSED',observer:true,navigator:'preview'}
function open(dir){
  for(const name of [dir,path.join(dir,'journal.jsonl')]){
    const f=fs.lstatSync(name,{throwIfNoEntry:false})
    if(f && (f.isSymbolicLink() || (name===dir ? !f.isDirectory() : !f.isFile() || f.nlink!==1 || f.size>8_000_000))) throw Error('Unsafe journal')
  }
  const store=new Store(dir)
  for(const [i,e] of store.entries.entries()){
    if(i%2===0){
      if(e.type!=='r6.expect' || e.baseline!==(store.entries[i-1]?.checksum??null) ||
         stamp(e.target)!==stamp(expected))throw Error('Invalid expectation')
    }else if(e.type!=='r6.result'||e.checkpoint!==store.entries[i-1].checksum||e.previous!==e.checkpoint||
      e.match!==(e.changed.length===0))throw Error('Invalid observation')
  }
  return store
}
export function last(dir=base){
  if(!fs.existsSync(dir))return {state:'EMPTY'}
  const store=open(dir), end=store.entries.at(-1)
  if(!end)return {state:'EMPTY'}
  if(end.type==='r6.expect')return {state:'UNKNOWN',next:'Свери прекъснатия опит преди повторение.'}
  return {state:end.match?'MATCH':'HOLD',runs:store.entries.length/2,prior:store.entries.at(-2).baseline,
    id:end.checksum,observation:end.observed,changed:end.changed}
}
export async function cycle(dir=base,check=inspect){
  const store=open(dir),prev=store.entries.at(-1)
  if(prev && (prev.type!=='r6.result' || !prev.match))return last(dir)
  const target={...expected}
  const before=store.append({type:'r6.expect',target,baseline:prev?.checksum??null,
    reference:prev?.reference??null,scope:'NEXT_TECHNICAL_REPLAY_NOT_ORIGINAL_RESEARCH'})
  // No silent retry on interruption. No user's task, quote or prompt is recorded.
  const r=await check({...pilotTemplate(),checked:true,condition:'ready'},{pilot:true})
  const observed={technical:r.pilot?.technical??'UNKNOWN',production:r.pilot?.production??'UNKNOWN',
    action:r.action??'UNKNOWN',observer:r.observer??false,navigator:r.navigator??'UNKNOWN'}
  const changed=Object.keys(target).filter(k=>observed[k]!==target[k])
  const reference=r.status==='REVIEW_ONLY' && r.sourceSha256 && r.assessmentSha256?
    stamp([r.sourceSha256,r.assessmentSha256,r.pilot?.quote]):null
  if(!reference || (prev && prev.reference!==reference))changed.push('reference')
  store.append({type:'r6.result',checkpoint:before.checksum,observed,reference,changed,match:changed.length===0})
  return last(dir)
}
if(import.meta.main){
  try{
    const cmd=process.argv[2]
    if(!['--check','--run'].includes(cmd))throw Error('Select mode')
    const r=cmd==='--run'?await cycle():last()
    console.log(JSON.stringify(r,null,2))
    if(r.state==='MATCH')console.log('Пробата съвпада с очакването за повторение. Няма разрешение за действие.')
    else if(r.state!=='EMPTY'){console.log('Пауза. Свери последния запис. Не повтаряй автоматично.');process.exitCode=2}
  }catch{console.error('STOP: журналът или проверката не е завършена. Не презаписвай и не повтаряй автоматично.');process.exitCode=1}
}
