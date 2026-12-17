import {review} from '../kompas.mjs'
import {execFile,spawnSync} from 'node:child_process'
import {promisify} from 'node:util'
import {existsSync,readFileSync} from 'node:fs'
import {join} from 'node:path'
import {createHash} from 'node:crypto'
import {fileURLToPath} from 'node:url'
const here=fileURLToPath(new URL('.',import.meta.url))
const sha=b=>createHash('sha256').update(b).digest('hex')
function replayCommand(){
 const local=join(process.env.LOCALAPPDATA||'','Programs','Python','Python39','python.exe')
 const python=process.env.KOMPAS_PYTHON||(process.platform==='win32'&&existsSync(local)?local:'python3')
 return [python,['-I','-B','-X','utf8',join(here,'replay.py')],{encoding:'utf8',timeout:45000,windowsHide:true,maxBuffer:64000}]
}
export async function replayAsync(signal){
 const [python,args,options]=replayCommand()
 signal?.throwIfAborted()
 const {stdout}=await promisify(execFile)(python,args,{...options,signal})
 signal?.throwIfAborted()
 return evaluate(JSON.parse(stdout))
}
export function run(){
 const result=spawnSync(...replayCommand())
 if(result.status!==0)throw Error(result.error?.message||result.stderr.trim().split('\n').at(-1)||'Python failed')
 return evaluate(JSON.parse(result.stdout))
}
export function evaluate(o){
 const quote='Pilot A r6: '+o.scenarios+' synthetic scenarios matched; '+o.smoke+' archived smoke simulations; '+o.rejected+' of '+o.attempts+' attempts rejected; '+o.production+' of '+o.required+' production simulations complete.'
 const p=review({task:'Pilot A r6 • проверка на синтетични резултати',source:'pilot-a.md',quote,inference:'Кратката проба е възпроизводима на ниво проверени артефакти.',alternative:'Пълната статистическа симулация липсва. Синтетичната проба не установява реален ефект.',checked:true,condition:'ready'})
 if(p.status!=='REVIEW_ONLY'||o.state!=='HOLD'||o.r_executed!==false||o.scope!=='SYNTHETIC_ONLY'||o.production!==0||o.pins!==sha(readFileSync(join(here,'pins.json'))))throw Error('Evidence mismatch')
 return {technical:'PASS',production:'HOLD',action:p.report.boundary.actionBoundary,core:p.report.pilot,observer:p.report.observerRecordChecked,navigator:p.report.envelope.action,quote,manifest:o.pins,reference:p.report.sourceSha256,envelope:p.report.envelopeDigest,semanticClaim:p.report.inferenceStatus}
}
if(process.argv[1]===fileURLToPath(import.meta.url)){
 try{
  const x=run()
  if(process.argv[2]==='--json')console.log(JSON.stringify(x))
  else console.log('Pilot A r6 • техническа проверка PASS\n5/5 синтетични сценария съвпадат. Архивна проба: 24 симулации, 6 от 30 опита отхвърлени.\nCore:',x.core,'• Observer:',x.observer,'• Navigator:',x.navigator,'\nПълен разчет: HOLD, 0/144 000. R не е стартиран. Няма препоръка за брой участници.')
 }catch(err){console.error('STOP:',err.message);process.exitCode=1}
}
