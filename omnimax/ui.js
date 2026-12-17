const token = location.hash.slice(1)
history.replaceState(null, '', '/')

const byId = id => document.getElementById(id)
const form = byId('reviewForm')
const field = name => form.elements.namedItem(name)
const buttons = [...document.querySelectorAll('[data-branch]')]
const statusBox = byId('status')
const output = byId('output')
const hints = {
  research: 'Кои факти се виждат в източника и какво добавя тълкуването?',
  deep: 'Кое допускане променя извода? Опитай и обратното обяснение.',
  clock: 'Кое е записано преди събитието и кое е установено след него?',
  eco: 'Какво ново допускаме и кое наблюдение би опровергало хипотезата?',
  build: 'Коя е най-малката обратима стъпка с проверим резултат?'
}
const sample = {
  task:'Провери ограниченията на локалния пример',
  source:'sample.md',
  quote:'Записът не е разрешение за действие.',
  inference:'Примерът отделя архивирането от изпълнението.',
  alternative:'Възможно е правилото да е само описание.',
  danger:{
    expected:'Да се установи дали точният цитат присъства в локалния файл.',
    environment:'Локална работна папка на Компас.',
    impact:'Само този преглед на един текстов източник.',
    risk:'low', reversible:true,
    what:'Точният цитат от sample.md.',
    how:'Буквално сравнение на текста и сверяване на отпечатъка.',
    behavior:'При липсващ цитат прегледът трябва да спре без потвърждение.',
    effect:'Показва се резултат на екрана. Източникът остава непроменен.'
  }
}
const mainKeys = ['task','source','quote','inference','alternative']
const detailKeys = ['expected','environment','impact','what','how','behavior','effect']
let branch = 'research'
let pilot = false
let generation = 0
let controller = null
let template = 'sample'
let blocked = false

function line(title, text, cls = 'line') {
  if(typeof text !== 'string' || !text.trim()) return
  const box = document.createElement('div')
  const label = document.createElement('strong')
  const body = document.createElement('p')
  box.className = cls
  label.textContent = title
  body.textContent = text
  box.append(label, body)
  output.append(box)
}
function heading(state, title, code) {
  output.replaceChildren()
  statusBox.textContent = title
  byId('code').textContent = code
  statusBox.closest('aside').dataset.state = state
}
function resetChecks() {
  field('ready').checked = false
  field('checked').checked = false
}
function reflect() {
  const valid = Boolean(token) && !blocked && !controller && field('ready').checked && field('checked').checked
  byId('submit').disabled = !valid
  byId('submitLabel').textContent = controller ? 'Зареждане…' : pilot ? 'Провери Pilot A' : 'Провери'
  byId('pilot').disabled = !token || Boolean(controller)
  byId('sample').setAttribute('aria-pressed',String(template==='sample'))
  byId('pilot').setAttribute('aria-pressed',String(pilot))
  byId('formTitle').textContent = pilot ? 'Pilot A · Синтетична проверка' : 'Твърдение и контекст'
  byId('guide').textContent = pilot ? 'Проверка на синтетични сценарии и архивни резултати. Без изследване върху хора.' : hints[branch]
  for (const b of buttons) b.setAttribute('aria-pressed',String(b.dataset.branch === branch))
  const risk = field('risk').value
  byId('riskTag').textContent = ({low:'Нисък риск',unknown:'Неизвестен риск',high:'Висок риск'})[risk]
  byId('riskTag').classList.toggle('warn',risk !== 'low')
  byId('hint').textContent = !token ? 'Отвори оригиналната връзка от локалния стартер.' :
    blocked ? 'Сесията е недостъпна. Отвори отново връзката от стартера.' :
    valid || controller ? '' : 'За проверка отбележи и двете полета.'
}
function cancel() {
  generation++
  controller?.abort()
  controller = null
}
function empty() {
  heading('idle','Очаква преглед','OMNIMAX · LOCAL')
  line('Какво ще видиш', 'Точния текст, откъде идва и какво остава непроверено.')
  line('Граница на проверката', 'Съвпадението на цитата не доказва извода.')
}
function fill(data, isPilot) {
  if(!data || !data.danger || !mainKeys.every(k=>typeof data[k]==='string') ||
    !detailKeys.every(k=>typeof data.danger[k]==='string') ||
    !['low','unknown','high'].includes(data.danger.risk) || typeof data.danger.reversible !== 'boolean') throw Error('template')
  for(const key of mainKeys) field(key).value = data[key]
  for(const key of [...detailKeys,'risk']) field(key).value = data.danger[key]
  field('reversible').checked = data.danger.reversible
  template = isPilot ? 'pilot' : 'sample'
  pilot = isPilot
  branch = 'research'
  resetChecks()
  byId('conditions').open = false
  empty()
  reflect()
}
function payload() {
  const take = keys => Object.fromEntries(keys.map(k=>[k,field(k).value]))
  return {branch,...take(mainKeys),checked:field('checked').checked,
    condition:field('ready').checked ? 'ready' : 'stop',
    danger:{...take(detailKeys),risk:field('risk').value,reversible:field('reversible').checked}}
}
function finished() {
  if(window.matchMedia('(max-width: 790px)').matches) {
    statusBox.closest('aside').scrollIntoView({block:'start'})
  }
}
function stop(reason) {
  cancel()
  resetChecks()
  heading('STOP','Спряно','STOP')
  line('Причина',reason)
  reflect()
}
function show(record) {
  if(!record || !['STOP','HOLD','REVIEW_ONLY'].includes(record.status)) throw Error('invalid')
  if(record.status === 'STOP') {
    stop(record.reason || 'Прегледът е прекратен.')
    return
  }
  if(record.status === 'HOLD') {
    resetChecks()
    heading('HOLD','Нужна е проверка','HOLD')
    line('Причина',record.reason || 'Недостатъчни данни за потвърждение.')
    line('Следваща проверка',record.next)
    return
  }
  if(record.action !== 'CLOSED') throw Error('boundary')
  heading('REVIEW_ONLY','Прегледът е готов','REVIEW_ONLY')
  line('Наблюдение',record.observed)
  if(typeof record.sourceSha256==='string' && /^[a-f0-9]{64}$/i.test(record.sourceSha256)) {
    line('🟢 Сверен отпечатък · SHA-256',record.sourceSha256,'hash')
  }
  line('⚪ Непроверен извод',record.inference)
  line('Алтернатива',record.alternative)
  if(record.pilot) {
    line('Pilot A · техническа проверка',record.pilot.technical)
    line('Пълен разчет',record.pilot.production)
    line('Архивна справка',record.pilot.quote)
  }
  line('🔵 Синтез',record.reason)
  line('Бележка',record.note)
  line('Следваща проверка',record.next)
  const trace = [record.core==='CLEAR' && 'Core · CLEAR',record.observer===true && 'Observer · OK',record.navigator==='preview' && 'Navigator · преглед'].filter(Boolean)
  if(trace.length) {
    const row = document.createElement('div')
    row.className='process'
    row.textContent=trace.join('   /   ')
    output.append(row)
  }
}
async function request(path, data) {
  if(!token || blocked) return
  cancel()
  const current = generation
  const ctrl = controller = new AbortController()
  const load = path === '/pilot-template'
  heading('loading',load ? 'Зареждане на Pilot A' : 'Проверявам…','LOCAL')
  reflect()
  try {
    const headers = {'X-Kompas-Session':token}
    if(!load) headers['Content-Type']='application/json'
    const res = await fetch(path,{method:load?'GET':'POST',headers,body:load?undefined:JSON.stringify(data),
      signal:ctrl.signal,redirect:'error',cache:'no-store',credentials:'omit',mode:'same-origin'})
    if(current!==generation)return
    if(res.status===401 || res.status===403) blocked=true
    const body = await res.json()
    if(current!==generation)return
    if(!res.ok && !['STOP','HOLD'].includes(body?.status)) throw Error('http')
    if(load && res.ok && !body.status) fill(body,true)
    else {show(body);finished()}
  } catch {
    if(current!==generation)return
    stop(blocked ? 'Нужна е нова локална сесия.' : 'Липсва валиден отговор. Провери връзката с локалния Компас.')
    finished()
  } finally {
    if(current===generation){controller=null;reflect()}
  }
}
form.addEventListener('input',event=>{
  cancel()
  if(!['checked','ready'].includes(event.target.name)){
    resetChecks()
    if(!pilot) template='custom'
  }
  empty()
  reflect()
})
form.addEventListener('invalid', event=>{
  if(byId('conditions').contains(event.target))byId('conditions').open=true
},true)
form.addEventListener('submit',event=>{
  event.preventDefault()
  if(!controller && !byId('submit').disabled)request(pilot && branch==='research' ? '/pilot' : '/review',payload())
})
byId('stop').addEventListener('click',()=>{
  stop('Прегледът е прекратен тук. Попълнените полета са запазени само на екрана.')
  byId('hint').textContent='Спряно. За нов преглед потвърди отново.'
})
byId('sample').addEventListener('click',()=>{cancel();fill(sample,false)})
byId('pilot').addEventListener('click',()=>{resetChecks();request('/pilot-template')})
for(const b of buttons) b.addEventListener('click',()=>{
  if(branch===b.dataset.branch && !controller)return
  cancel()
  branch=b.dataset.branch
  if(branch!=='research' && pilot){pilot=false;template='custom'}
  resetChecks()
  empty()
  reflect()
})
window.addEventListener('pagehide',()=>{cancel();resetChecks();empty();reflect()})
if(!token){
  byId('session').classList.add('off')
  byId('sessionText').textContent='Без сесия'
}
fill(sample,false)
