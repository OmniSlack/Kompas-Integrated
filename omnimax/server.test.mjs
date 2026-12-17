import test from 'node:test'
import assert from 'node:assert/strict'
import { request } from 'node:http'
import { once } from 'node:events'
import { start } from './server.mjs'

async function fixture(t, options = {}) {
  const calls = []
  const app = await start({
    inspect: async (data, { pilot, signal }) => {
      calls.push({ data, pilot, signal })
      return { status: 'REVIEW_ONLY', action: 'CLOSED', pilot }
    },
    pilotTemplate: () => ({ task: 'Локална проба' }),
    ...options
  })
  t.after(() => app.close())
  const { origin, hash } = new URL(app.url)
  const session = { 'X-Kompas-Session': hash.slice(1) }
  const post = { ...session, Origin: origin, 'Content-Type': 'application/json' }

  function send(path, method = 'GET', headers = {}, body) {
    return new Promise((resolve, reject) => {
      const req = request(origin, { path, method, headers, agent: false }, res => {
        let text = ''
        res.setEncoding('utf8')
        res.on('data', chunk => { text += chunk })
        res.on('error', reject)
        res.on('end', () => resolve({ code: res.statusCode, headers: res.headers, text }))
      })
      req.on('error', reject)
      if (Array.isArray(body)) {
        for (const chunk of body) req.write(chunk)
        req.end()
      } else req.end(body)
    })
  }
  return { ...app, origin, session, post, send, calls }
}

test('loopback-only session, fixed assets and strict response headers', async t => {
  const app = await fixture(t)
  assert.equal(app.server.address().address, '127.0.0.1')
  assert.match(app.url, /^http:\/\/127\.0\.0\.1:\d+\/#([0-9a-f]{64})$/)
  for (const path of ['/', '/ui.js', '/style.css']) {
    const { code, headers, text } = await app.send(path)
    assert.equal(code, 200)
    assert.ok(text.length > 10)
    assert.ok(!text.includes(app.session['X-Kompas-Session']))
    assert.equal(headers['cache-control'], 'no-store')
    assert.equal(headers['access-control-allow-origin'], undefined)
    assert.match(headers['content-security-policy'], /script-src 'self'/)
    assert.doesNotMatch(headers['content-security-policy'], /unsafe-|\*/)
  }
  for (const path of ['/gate.mjs', '/../server.mjs', '/ui.js?x', '/review', '/pilot', '/favicon.ico']) {
    assert.equal((await app.send(path)).code, 404)
  }
  assert.equal((await app.send('/review', 'OPTIONS')).code, 404)
  assert.equal((await app.send('/pilot-template', 'POST', app.post, '{}')).code, 404)
  await app.close()
  assert.equal(app.server.listening, false)
})

test('exact host, origin and per-instance token required; no reflected input', async t => {
  const { send, session, post, calls } = await fixture(t)
  const other = await fixture(t)
  assert.equal((await send('/pilot-template')).code, 401)
  assert.equal((await send('/pilot-template', 'GET', other.session)).code, 401)
  assert.equal((await send('/', 'GET', { Host: 'localhost' })).code, 403)
  assert.equal((await send('/pilot-template', 'GET', { ...session, Origin: 'null' })).code, 403)
  const { Origin, ...noOrigin } = post
  for (const [headers, expected] of [
    [noOrigin, 403],
    [{ ...post, Host: 'example.invalid' }, 403],
    [{ ...post, Origin: Origin + '/' }, 403],
    [{ ...post, Origin: 'https://example.invalid' }, 403],
    [{ Origin }, 401],
    [{ ...post, 'X-Kompas-Session': 'x'.repeat(64) }, 401],
    [{ ...post, ...other.session }, 401],
    [{ ...post, 'Content-Type': 'text/plain' }, 415],
    [{ ...post, 'Content-Encoding': 'gzip' }, 415]
  ]) {
    const result = await send('/review', 'POST', headers, '{"private":"never echo"}')
    assert.equal(result.code, expected)
    assert.equal(result.headers['access-control-allow-origin'], undefined)
    assert.ok(!result.text.includes('never echo'))
    assert.equal(JSON.parse(result.text).action, 'CLOSED')
  }
  assert.equal(calls.length, 0)
})

test('authenticated template, review and pilot use independent route selection', async t => {
  const { send, session, post, calls } = await fixture(t)
  const template = await send('/pilot-template', 'GET', session)
  assert.deepEqual(JSON.parse(template.text), { task: 'Локална проба' })
  for (const path of ['/review', '/pilot']) {
    const data = { pilot: path !== '/pilot', task: 'тест' }
    const result = await send(path, 'POST', post, JSON.stringify(data))
    assert.equal(result.code, 200)
    assert.equal(JSON.parse(result.text).pilot, path === '/pilot')
    assert.deepEqual(calls.at(-1).data, data)
    assert.ok(calls.at(-1).signal instanceof AbortSignal)
  }
  assert.equal(calls.length, 2)
})

test('byte limits for fixed and chunked bodies, invalid JSON and UTF-8', async t => {
  const { send, post, calls } = await fixture(t)
  for (const body of ['null', '[]', '{', '', Buffer.from([123, 34, 255, 34, 58, 49, 125])]) {
    assert.equal((await send('/review', 'POST', post, body)).code, 400)
  }
  const big = 'я'.repeat(33000)
  for (const body of [big, ['{"a":"', big, '"}']]) {
    assert.equal((await send('/pilot', 'POST', post, body)).code, 413)
  }
  assert.equal(calls.length, 0)
})

test('one active inspection; a disconnected browser aborts the gate', async t => {
  const started = Promise.withResolvers()
  const cancelled = Promise.withResolvers()
  const { origin, post, send } = await fixture(t, {
    inspect: async (_, { signal }) => {
      started.resolve()
      await once(signal, 'abort')
      cancelled.resolve()
    }
  })
  const req = request(origin + '/review', { method: 'POST', headers: post, agent: false })
  req.on('error', () => {})
  req.end('{}')
  await started.promise
  assert.equal((await send('/pilot', 'POST', post, '{}')).code, 409)
  req.destroy()
  await cancelled.promise
})

test('timeout stops the inspection, errors stay private and idle shutdown closes the socket', async t => {
  let gateSignal
  const app = await fixture(t, {
    timeoutMs: 80, idleMs: 600,
    inspect: async (_, { signal }) => {
      if (gateSignal) throw Error('private details')
      gateSignal = signal
      await once(signal, 'abort')
    }
  })
  const timed = await app.send('/review', 'POST', app.post, '{}')
  assert.equal(timed.code, 504)
  assert.equal(gateSignal.aborted, true)
  const failed = await app.send('/pilot', 'POST', app.post, '{}')
  assert.equal(failed.code, 500)
  assert.ok(!failed.text.includes('private details'))
  await once(app.server, 'close')
  assert.equal(app.server.listening, false)
})
