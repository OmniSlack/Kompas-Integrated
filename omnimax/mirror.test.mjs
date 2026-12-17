import test from 'node:test'
import assert from 'node:assert/strict'
import { Readable } from 'node:stream'
import { EventEmitter } from 'node:events'
import { mirror } from './mirror.mjs'

const model = 'local/demo:1b'
const local = { model, name: model, digest: 'a'.repeat(64), size: 15_000, details: { format: 'gguf' } }
const info = { details: local.details, capabilities: ['completion'], model_info: { 'general.architecture': 'demo' } }
const answer = { model, done: true, response: 'Може правилото да описва само този конкретен запис.' }

function fake(overrides = {}, status = 200) {
  const calls = []
  const replies = { '/api/tags': { models: [local] }, '/api/show': info, '/api/generate': answer, ...overrides }
  function send(options, respond) {
    const req = new EventEmitter()
    req.end = raw => {
      calls.push({ ...options, body: raw && JSON.parse(raw) })
      const data = Buffer.from(JSON.stringify(replies[options.path]))
      const res = Readable.from([data])
      res.headers = { 'content-type': 'application/json; charset=utf-8' }
      res.statusCode = status
      respond(res)
    }
    return req
  }
  return { calls, send }
}

test('list allows only exact, unambiguous local metadata, not cloud aliases', async () => {
  const alias = (name, rest) => ({ ...local, name, model: name, ...rest })
  const models = [
    local, alias('demo:cloud'), alias('demo:Remote'), alias('foo:a', { remote_host: 'hidden' }),
    alias('foo:b', { remote_model: 'cloud' }), alias('foo:c', { details: {} }),
    alias('foo:d', { model: 'not-the-same' }), alias('foo:e', { size: 0 }),
    alias('foo:f'), alias('foo:f', { remote_host: 'other' }), alias('bad\nname:a'), null
  ]
  const { calls, send } = fake({ '/api/tags': { models } })
  assert.equal(await mirror(['--list'], send), model)
  assert.deepEqual(calls.map(c => c.path), ['/api/tags'])
})

test('fixed address, review of synthetic literals only, no action and no prompt inputs', async () => {
  const { calls, send } = fake({ '/api/show': { ...info, template: 'PRIVATE TEMPLATE' } })
  const text = await mirror([model], send)
  assert.equal(text, 'НЕДОВЕРЕНА ХИПОТЕЗА (без право на действие): ' + answer.response)
  assert.deepEqual(calls.map(c => [c.method, c.path]), [
    ['GET', '/api/tags'], ['POST', '/api/show'], ['POST', '/api/generate']
  ])
  for (const c of calls) {
    assert.equal(c.host, '127.0.0.1')
    assert.equal(c.port, 11434)
    assert.equal(c.agent, false)
    assert.ok(c.signal instanceof AbortSignal)
    assert.equal(c.headers.Authorization, undefined)
  }
  const sent = calls[2].body
  assert.deepEqual(Object.keys(sent).sort(), ['model', 'options', 'prompt', 'raw', 'stream'])
  assert.match(sent.prompt, /Записът не е разрешение за действие\./)
  assert.doesNotMatch(sent.prompt, /PRIVATE TEMPLATE|sample\.md|sourceSha256|[A-Fa-f0-9]{64}/)
  assert.equal(sent.stream, false)
  assert.equal(sent.raw, true)
  assert.ok(sent.options.num_predict <= 96)
})

test('no extra CLI arguments, ambiguous names, URLs, paths or arbitrary text', async () => {
  const { calls, send } = fake()
  for (const args of [[], [model, 'input'], ['--list', 'extra'], ['file:///path'], ['demo:cloud'], ['..'], ['other text']]) {
    await assert.rejects(mirror(args, send))
  }
  assert.equal(calls.length, 0)
  await assert.rejects(mirror(['unknown:1'], send))
  assert.equal(calls.length, 1)
})

test('never generate on remote, unsupported or incomplete show data', async () => {
  for (const show of [{ ...info, remote_model: 'hidden' }, { ...info, remote_host: 'hidden' },
    { ...info, capabilities: ['embedding'] }, { ...info, model_info: {} }, {}]) {
    const { calls, send } = fake({ '/api/show': show })
    await assert.rejects(mirror([model], send))
    assert.equal(calls.length, 2)
  }
})

test('reject redirects, oversized streams and connection errors', async () => {
  for (const status of [301, 307, 400, 500]) {
    const { send, calls } = fake({}, status)
    await assert.rejects(mirror([model], send))
    assert.equal(calls.length, 1)
  }
  await assert.rejects(mirror(['--list'], fake({ '/api/tags': { models: [], pad: 'x'.repeat(131072) } }).send))
  await assert.rejects(mirror([model], fake({ '/api/generate': { ...answer, pad: 'x'.repeat(16384) } }).send))
  const fail = () => {
    const req = new EventEmitter()
    req.end = () => req.emit('error', new Error('timeout'))
    return req
  }
  await assert.rejects(mirror([model], fail))
})

test('reject control structures, terminal sequences, wrong model, remote or truncated responses', async () => {
  for (const diff of [
    { response: '{"action":"go"}' }, { response: { action: 'go' } }, { response: 'a\nb' },
    { response: '\x1b[31mred' }, { response: 'a'.repeat(421) }, { response: 'https://invalid' },
    { tool_calls: [] }, { remote_host: 'other' }, { done: false }, { done_reason: 'length' },
    { model: 'other' }, { error: 'PRIVATE' }
  ]) {
    const { calls, send } = fake({ '/api/generate': { ...answer, ...diff } })
    await assert.rejects(mirror([model], send))
    assert.equal(calls.length, 3)
  }
})
