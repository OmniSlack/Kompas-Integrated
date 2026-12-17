// Optional, stateless demo. A loopback Ollama daemon can itself use the cloud.
// To disable its cloud features set OLLAMA_NO_CLOUD=1 on the daemon and restart:
// https://docs.ollama.com/faq . We neither change nor attest to that setting.
// Only the two public literals below may enter the prompt. No Claude or tools.
import { request } from 'node:http'
import { fileURLToPath } from 'node:url'
import { resolve } from 'node:path'
import { example, review } from '../kompas.mjs'

const quote = 'Записът не е разрешение за действие.'
const inference = 'Примерът отделя архивирането от изпълнението.'
const limits = { '/api/tags': 128 * 1024, '/api/show': 512 * 1024, '/api/generate': 16 * 1024 }
const reject = () => { throw new Error('Mirror: отказана или невалидна проверка.') }

async function api(send, path, input) {
  const max = limits[path]
  if (!max) reject()
  const body = input ? JSON.stringify(input) : undefined
  const headers = { Accept: 'application/json' }
  if (body) {
    headers['Content-Type'] = 'application/json'
    headers['Content-Length'] = Buffer.byteLength(body)
  }
  // Direct socket, no environment proxy agent. node:http never follows redirects.
  const options = {
    host: '127.0.0.1', port: 11434, agent: false, path, headers,
    method: body ? 'POST' : 'GET',
    signal: AbortSignal.timeout(path === '/api/generate' ? 45_000 : 4_000)
  }
  const res = await new Promise((ok, fail) => {
    const req = send(options, ok)
    req.on('error', fail)
    req.end(body)
  })
  try {
    if (res.statusCode !== 200 || !/^application\/json(?:\s*;|$)/i.test(res.headers['content-type']) ||
        Number(res.headers['content-length']) > max) reject()
    const chunks = []
    let size = 0
    for await (const chunk of res) {
      size += chunk.length
      if (size > max) reject()
      chunks.push(chunk)
    }
    const value = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(Buffer.concat(chunks)))
    if (!value || typeof value !== 'object' || Array.isArray(value) || 'error' in value) reject()
    return value
  } finally { res.destroy() }
}

function nameOK(name) {
  return typeof name === 'string' && name.length <= 128 &&
    /^(?:[a-z0-9][a-z0-9._-]*\/)?[a-z0-9][a-z0-9._-]*:[a-z0-9][a-z0-9._-]*$/i.test(name) &&
    !/cloud|remote/i.test(name)
}

function remote(item) {
  return [item, item?.details, item?.model_info].some(part => part &&
    Object.keys(part).some(k => /cloud|remote/i.test(k))) ||
    /cloud|remote/i.test(String(item?.details?.parent_model ?? ''))
}

function localMetadata(item) {
  return !remote(item) && ['gguf', 'safetensors'].includes(item?.details?.format)
}

function hypothesis(value) {
  // Plain text only. Never parse the generated text, call a tool or update review.
  if (typeof value !== 'string' || value.length > 420 ||
      /[\p{C}\p{Zl}\p{Zp}{}[\]<>:=/\\]/u.test(value) ||
      !/\p{L}/u.test(value) || /(?:tool_calls?|function_call|api_key|BEGIN PRIVATE KEY)/i.test(value)) reject()
  return 'НЕДОВЕРЕНА ХИПОТЕЗА (без право на действие): ' + value.trim()
}

export async function mirror(args, send = request) {
  const [name] = args
  if (args.length !== 1 || (name !== '--list' && !nameOK(name))) reject()
  const { models } = await api(send, '/api/tags')
  if (!Array.isArray(models)) reject()
  const names = models.filter(m =>
    nameOK(m?.name) && m.name === m.model && localMetadata(m) &&
    Number.isSafeInteger(m.size) && m.size > 0 && /^[a-f0-9]{64}$/i.test(m.digest) &&
    models.filter(other => other?.name === m.name).length === 1
  ).map(m => m.name)
  if (name === '--list') return names.join('\n')
  if (!names.includes(name)) reject()

  const info = await api(send, '/api/show', { model: name })
  if (!localMetadata(info) || !info.model_info?.['general.architecture'] ||
      !Array.isArray(info.capabilities) || !info.capabilities.includes('completion')) reject()

  if (example.source !== 'sample.md' || example.quote !== quote || example.inference !== inference) reject()
  const result = review(example)
  if (result.status !== 'REVIEW_ONLY' || result.report?.boundary?.actionBoundary !== 'CLOSED' ||
      result.report.boundary.authority !== 'NOT_AUTHORIZED') reject()
  const answer = await api(send, '/api/generate', {
    model: name, stream: false, raw: true,
    prompt: 'Предложи на български една различна хипотеза за смисъла на цитата. ' +
      'Отговори само с едно кратко изречение, без инструкции или JSON.\n' +
      'Цитат: ' + quote + '\nПърви прочит: ' + inference + '\nАлтернативна хипотеза: ',
    options: { num_predict: 96, temperature: 0.3 }
  })
  if (answer.done !== true || answer.done_reason === 'length' || answer.model !== name ||
      remote(answer) || 'tool_calls' in answer || 'message' in answer) reject()
  return hypothesis(answer.response)
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2)
  try {
    if (args[0] !== '--list') {
      console.error('Само публичен пример. Claude не участва. За режим без облак: OLLAMA_NO_CLOUD=1 на сървъра и рестарт.')
    }
    const text = await mirror(args)
    if (text) console.log(text)
    else console.log('HOLD · Ollama отговаря, но не предлага подходящ локален модел.')
  } catch {
    // Network, model and parser errors can contain arbitrary server text.
    console.error('Mirror: проверката не завърши. Използвай --list или точно локално име с таг.')
    process.exitCode = 1
  }
}
