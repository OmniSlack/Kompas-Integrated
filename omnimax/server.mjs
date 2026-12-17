import { spawn } from 'node:child_process'
import { randomBytes, timingSafeEqual } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import { join } from 'node:path'

const local = '127.0.0.1'
const limit = 64 * 1024
const headers = {
  'Cache-Control': 'no-store',
  'Content-Security-Policy': "default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self'; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'",
  'X-Content-Type-Options': 'nosniff',
  'X-Frame-Options': 'DENY',
  'Cross-Origin-Resource-Policy': 'same-origin',
  'Referrer-Policy': 'no-referrer',
  'Permissions-Policy': 'camera=(), microphone=(), geolocation=()'
}

function send(res, code, body, type = 'application/json') {
  if (res.destroyed || res.writableEnded) return
  const bytes = type === 'application/json' ? JSON.stringify(body) : body
  res.writeHead(code, { ...headers, 'Content-Type': type + '; charset=utf-8' })
  res.end(bytes)
}

function deny(res, code, reason = 'Заявката е отказана.', status = 'STOP') {
  res.setHeader('Connection', 'close')
  send(res, code, { status, reason, action: 'CLOSED' })
}

async function readObject(req, res) {
  const chunks = []
  let size = 0
  // Drain a small overrun without buffering it: an early Windows socket close
  // can reset the connection before the client receives its 413.
  for await (const chunk of req.iterator({ destroyOnReturn: false })) {
    size += chunk.length
    if (size > 2 * limit) break
    if (size <= limit) chunks.push(chunk)
  }
  if (size > limit) return deny(res, 413, 'Прегледът допуска до 64 KiB.')
  try {
    const text = new TextDecoder('utf-8', { fatal: true }).decode(Buffer.concat(chunks))
    const data = JSON.parse(text)
    if (data && typeof data === 'object' && !Array.isArray(data)) return data
  } catch { /* Never echo input or parser errors. */ }
  deny(res, 400, 'Необходим е валиден JSON обект.')
}

export async function start(options = {}) {
  const { timeoutMs = 90_000, idleMs = 20 * 60_000 } = options
  const gate = options.inspect && options.pilotTemplate ? options : await import('./gate.mjs')
  const inspect = options.inspect ?? gate.inspect
  const pilotTemplate = options.pilotTemplate ?? gate.pilotTemplate
  const assets = new Map()
  for (const [path, name, type] of [
    ['/', 'index.html', 'text/html'],
    ['/ui.js', 'ui.js', 'text/javascript'],
    ['/style.css', 'style.css', 'text/css']
  ]) {
    assets.set(path, { bytes: await readFile(new URL(name, import.meta.url)), type })
  }
  const secret = randomBytes(32)
  let host, idle, active, closing
  const server = createServer({
    headersTimeout: 5_000, requestTimeout: 10_000, connectionsCheckingInterval: 1_000,
    keepAliveTimeout: 3_000, maxHeaderSize: 8_192
  }, (req, res) => {
    handle(req, res).catch(() => {
      if (!res.headersSent && !res.destroyed) deny(res, 500, 'Прегледът не завърши.')
      else res.destroy()
    })
  })
  server.maxConnections = 32
  server.on('checkContinue', (req, res) => deny(res, 417))
  server.on('checkExpectation', (req, res) => deny(res, 417))
  server.on('connect', (req, socket) => socket.destroy())

  function armIdle() {
    clearTimeout(idle)
    if (!closing) idle = setTimeout(close, idleMs).unref()
  }

  function close() {
    if (closing) return closing
    clearTimeout(idle)
    closing = new Promise(resolve => server.close(resolve))
    active?.abort()
    server.closeAllConnections()
    return closing
  }

  async function handle(req, res) {
    const { method, url, headers: h, headersDistinct: distinct } = req
    const origin = 'http://' + host
    if (closing || distinct.host?.length !== 1 || h.host !== host ||
        (h.origin !== undefined && (distinct.origin.length !== 1 || h.origin !== origin)) ||
        (method === 'POST' && h.origin !== origin)) return deny(res, 403)
    if (method === 'GET' && assets.has(url)) {
      const { bytes, type } = assets.get(url)
      return send(res, 200, bytes, type)
    }
    const template = method === 'GET' && url === '/pilot-template'
    if (!template && !(method === 'POST' && (url === '/review' || url === '/pilot'))) {
      return deny(res, 404)
    }
    const token = h['x-kompas-session']
    if (distinct['x-kompas-session']?.length !== 1 || !/^[a-f0-9]{64}$/.test(token) ||
        !timingSafeEqual(secret, Buffer.from(token, 'hex'))) return deny(res, 401)
    if (template) {
      armIdle()
      return send(res, 200, pilotTemplate())
    }
    if (h['content-encoding'] !== undefined || distinct['content-type']?.length !== 1 ||
        !/^application\/json(?:\s*;\s*charset=utf-8)?$/i.test(h['content-type'])) return deny(res, 415)
    if (Number(h['content-length']) > 2 * limit) return deny(res, 413, 'Прегледът допуска до 64 KiB.')
    if (active) return deny(res, 409, 'Вече тече преглед. Изчакай завършването му.', 'HOLD')

    const controller = active = new AbortController()
    const { signal } = controller
    clearTimeout(idle)
    res.once('close', () => { if (!res.writableEnded) controller.abort() })
    const timer = setTimeout(() => {
      if (!res.destroyed && !res.writableEnded) deny(res, 504, 'Времето за преглед изтече.')
      controller.abort()
      armIdle()
    }, timeoutMs).unref()
    try {
      const data = await readObject(req, res)
      if (!data || signal.aborted) return
      const result = await inspect(data, { pilot: url === '/pilot', signal })
      if (!signal.aborted) send(res, 200, result)
    } finally {
      // Do not admit a second inspection until the first has actually stopped.
      clearTimeout(timer)
      active = undefined
      armIdle()
    }
  }

  await new Promise((resolve, reject) => {
    server.once('error', reject)
    server.listen(0, local, () => {
      server.off('error', reject)
      host = local + ':' + server.address().port
      resolve()
    })
  })
  armIdle()
  return { server, url: 'http://' + host + '/#' + secret.toString('hex'), close }
}

if (import.meta.main) {
  const { url, close } = await start()
  process.once('SIGINT', close)
  process.once('SIGTERM', close)
  console.log('OmniMax · лична локална връзка (не споделяй):\n' + url)
  console.log('Ctrl+C за спиране. Сесията изтича след 20 минути без активност.')
  if (process.argv.includes('--open') && process.platform === 'win32') {
    // Both the executable and the URL are local choices; no shell or user argument.
    const browser = spawn(join(process.env.SystemRoot, 'explorer.exe'), [url], {
      shell: false, windowsHide: true, stdio: 'ignore'
    })
    browser.once('error', () => console.error('Отвори връзката ръчно.'))
    browser.unref()
  }
}
