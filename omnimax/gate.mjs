import {review} from '../kompas.mjs'
import {replayAsync} from '../research/check.mjs'
import usability from './usability.cjs'
import {createHash} from 'node:crypto'

const branches = new Map([
  ['research',['Kompas Research','Потърси втори, независим източник за извода.']],
  ['deep',['Self Deep Dive','Кое твое допускане би променило тълкуването?']],
  ['clock',['OmniClock','Свери първичния запис на прогнозата с времето на наблюдението.']],
  ['eco',['OmniEco','Какво наблюдение би опровергало хипотезата?']],
  ['build',['Shadow Navigator','Опиши обратим тест на една стъпка и очаквания резултат.']]
])
const quote = 'Pilot A r6: 5 synthetic scenarios matched; 24 archived smoke simulations; 6 of 30 attempts rejected; 0 of 144000 production simulations complete.'
export function pilotTemplate(){
  return {
    branch:'research', task:'Провери възпроизводимостта на Pilot A r6', source:'pilot-a.md', quote,
    inference:'Синтетичната проба е възпроизводима в проверения обхват.',
    alternative:'Съгласието с архива не е независим експеримент и не установява ефект при хора.',
    danger:{
      expected:'Пет съвпадащи сценария и проверка на 24 архивни симулации.',
      environment:'Локален Python и фиксиран пакет r6.',impact:'Синтетични данни, без R и без участници.',
      risk:'low',reversible:true,what:'Техническата проба r6.',
      how:'Сверява файловете, преизчислява сценариите и проверява архивните опити.',
      behavior:'При разминаване прекратява проверката.',
      effect:'Показва локален отчет. Не стартира пълния разчет.'
    }
  }
}

const stop = reason => ({status:'STOP',action:'CLOSED',reason})
const hold = (reason,next) => ({status:'HOLD',action:'CLOSED',reason,next})
const object = x => x !== null && typeof x==='object' && !Array.isArray(x)
const extra = (x,keys) => Object.keys(x).some(k=>!keys.includes(k))
const valid = t => typeof t==='string' && t.length<=2000 && t.trim().length>0 && !/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f\u202a-\u202e\u2066-\u2069]/u.test(t)
const questionKeys = ['expected','environment','impact','what','how','behavior','effect']
const fields = ['task','source','quote','inference','alternative']

function screen(x,pilot){
  if (!object(x) || x.condition!=='ready') return stop('Няма изрична готовност за преглед.')
  if (!branches.has(x.branch) || extra(x,[...fields,'branch','condition','checked','danger']))
    return stop('Непознат режим или недопустимо поле. Не приемам разрешения.')
  const d=x.danger
  if (!object(d)) return hold('Няма оценка на риска.','Отвори „Условия и риск“.')
  if (extra(d,[...questionKeys,'risk','reversible'])) return stop('Непознато поле в оценката на риска.')
  if (d.risk==='high' || d.reversible===false) return stop('Посочен е висок риск или необратима стъпка.')
  if (d.risk!=='low' || d.reversible!==true) return hold('Рискът или обратимостта са неясни.','Уточни възможния ефект и как се връщаш назад.')
  if (x.checked!==true || !fields.every(k=>valid(x[k])) || !questionKeys.every(k=>valid(d[k])))
    return hold('Има непопълнено поле или необсъдена алтернатива.','Прегледай четирите въпроса, обхвата и алтернативата.')
  // Browser requests never expose the private index, journal or arbitrary filesystem paths.
  if (!/^[\p{L}\p{N}_ -]{1,100}\.(md|txt)$/iu.test(x.source)) return stop('Само име на .md или .txt от inbox.')
  if (pilot && (x.branch!=='research' || x.source!=='pilot-a.md' || x.quote!==quote))
    return stop('Източникът и цитатът на Pilot A са фиксирани. Зареди отново пробата.')
  const result=usability.sudi({ime:x.task,otgovori:{ima_li:d.what,kak:d.how,kakvo:d.behavior,na_teren:d.effect}})
  if (result.izhod!==usability.IZHOD.IZPOLZVAEM)
    return hold('Липсва описание на механизма или приложението на терен.',result.sledvashto)
  if (questionKeys.some(k=>/^(?:не знам|неизвестно|unknown|n\/?a|none|[-—?]+)$/iu.test(d[k].trim())))
    return hold('Има неуточнено условие.','Допълни условията, без да гадаеш.')
}

export async function inspect(data,{pilot=false,signal}={}){
  if (signal?.aborted) return stop('Прекъснат преглед.')
  const blocked=screen(data,pilot)
  if (blocked) return blocked
  const {branch,danger,...query}=data
  const [mode,next]=branches.get(branch)
  try {
    const checked=review(query)
    if (checked.status==='STOP') return stop('КОМПАС спря прегледа.')
    if (checked.status!=='REVIEW_ONLY') return hold(
      checked.reason==='quote_not_found'?'Цитатът не е намерен дословно.':'Липсва реална алтернатива или потвърдено наблюдение.',
      'Сравни с оригинала и провери алтернативата.')
    const r=checked.report
    if (r.boundary.authority!=='NOT_AUTHORIZED' || r.boundary.actionBoundary!=='CLOSED' ||
        r.envelope.action!=='preview' || r.inferenceStatus!=='UNVERIFIED') return stop('Прегледът излиза от допустимия обхват.')
    const out={
      status:'REVIEW_ONLY',action:'CLOSED',branch,mode,core:r.pilot,observer:r.observerRecordChecked,
      navigator:r.envelope.action,sourceSha256:r.sourceSha256,observed:query.source+' · '+query.quote,
      inference:query.inference,alternative:query.alternative,reason:mode+' · Потвърдено е само присъствието на цитата.',
      note:'Опасностите са описани от оператора. Няма независимо потвърждение или разрешение.',next,
      assessmentSha256:createHash('sha256').update(JSON.stringify([branch,danger,r.intent,pilot])).digest('hex')
    }
    if (pilot){
      const p=await replayAsync(signal)
      if (p.technical!=='PASS' || p.production!=='HOLD' || p.reference!==r.sourceSha256 || p.quote!==query.quote ||
          p.action!=='CLOSED' || p.observer!==true || p.navigator!=='preview') return stop('Разминаване в пробата.')
      out.pilot={technical:p.technical,production:p.production,quote:p.quote}
      out.reason='5/5 синтетични сценария съвпадат. 24 архивни симулации, 6 от 30 опита отхвърлени.'
      out.note='Пълен разчет: 0 от 144 000. R не е стартиран. Това не е изследване върху хора.'
      out.next='Сравни резултата с отделно възпроизвеждане, преди да правиш извод за ефект.'
    }
    return signal?.aborted?stop('Прекъснат преглед.'):out
  } catch {
    return stop(signal?.aborted?'Прекъснат преглед.':pilot?'Пробата не завърши. Провери Python, източника и файловете r6.':'Източникът или прегледът е недостъпен. Провери файла в inbox.')
  }
}
