process.env.NODE_ENV = 'test'
process.env.DATABASE_URL = process.env.DATABASE_URL || 'postgres://127.0.0.1:5432/whoop'
process.env.DASHBOARD_API_KEY = 'test-dashboard-key'
process.env.WHOOP_CLIENT_ID = 'test-client-id'
process.env.WHOOP_CLIENT_SECRET = 'test-whoop-client-secret'
process.env.WHOOP_REDIRECT_URI = 'http://127.0.0.1:3333/whoop/callback'
// Set before server.js loads dotenv so a local .env cannot redirect tests.
process.env.ROUTINE_WEBHOOK_URL = ''
process.env.ROUTINE_WEBHOOK_SECRET = ''

const { describe, it, before, after } = require('node:test')
const assert = require('node:assert/strict')
const crypto = require('crypto')
const http = require('http')
const app = require('../server')

const WHOOP_SECRET = process.env.WHOOP_CLIENT_SECRET
const ROUTINE_SECRET = 'test-routine-webhook-secret'
const WORKOUT_ID = 'ecfc6a15-4661-442f-a9a4-f160dd7afae8'
const USER_ID = 4562132
const TRACE_ID = 'trace-do-not-forward'

let server
let port

function request({ method = 'GET', path: urlPath = '/', headers = {}, body = null }) {
  return new Promise((resolve, reject) => {
    const req = http.request({
      hostname: '127.0.0.1',
      port,
      method,
      path: urlPath,
      headers
    }, res => {
      const chunks = []
      res.on('data', chunk => chunks.push(chunk))
      res.on('end', () => {
        resolve({
          status: res.statusCode,
          headers: res.headers,
          body: Buffer.concat(chunks).toString('utf8')
        })
      })
    })
    req.on('error', reject)
    if (body != null) req.write(body)
    req.end()
  })
}

function webhookSignature(raw, timestamp, secret = WHOOP_SECRET) {
  return crypto.createHmac('sha256', secret).update(timestamp + raw).digest('base64')
}

function whoopBody(type, id = WORKOUT_ID) {
  return JSON.stringify({
    user_id: USER_ID,
    id,
    type,
    trace_id: TRACE_ID,
    score: { strain: 12.5, recovery_score: 80 }
  })
}

async function postWebhook({ raw, timestamp = '1710000000000', signature, headers = {} }) {
  const signed = signature === undefined ? webhookSignature(raw, timestamp) : signature
  const reqHeaders = {
    'Content-Type': 'application/json',
    'Content-Length': Buffer.byteLength(raw),
    'x-whoop-signature-timestamp': timestamp,
    ...headers
  }
  if (signed !== null) reqHeaders['x-whoop-signature'] = signed
  return request({
    method: 'POST',
    path: '/whoop/webhook',
    headers: reqHeaders,
    body: raw
  })
}

function hubSignature(raw, secret = ROUTINE_SECRET) {
  return 'sha256=' + crypto.createHmac('sha256', secret).update(raw).digest('hex')
}

async function withEnv(vars, fn) {
  const saved = new Map()
  for (const [key, value] of Object.entries(vars)) {
    saved.set(key, Object.prototype.hasOwnProperty.call(process.env, key) ? process.env[key] : undefined)
    if (value == null) delete process.env[key]
    else process.env[key] = value
  }
  try {
    return await fn()
  } finally {
    for (const [key, value] of saved) {
      if (value === undefined) delete process.env[key]
      else process.env[key] = value
    }
  }
}

async function withStub(onRequest, fn) {
  const requests = []
  const stub = http.createServer((req, res) => {
    const chunks = []
    req.on('data', chunk => chunks.push(chunk))
    req.on('end', () => {
      requests.push({
        method: req.method,
        raw: Buffer.concat(chunks).toString('utf8'),
        headers: req.headers
      })
      onRequest(req, res, requests)
    })
    req.on('error', () => {})
  })
  await new Promise(resolve => stub.listen(0, '127.0.0.1', resolve))
  const url = `http://127.0.0.1:${stub.address().port}/hook`
  try {
    await fn({ url, requests })
  } finally {
    stub.closeAllConnections()
    await new Promise(resolve => stub.close(resolve))
  }
}

function assertForwarded(requests, { type, id }) {
  assert.equal(requests.length, 1)
  const forwarded = requests[0]
  const expectedRaw = JSON.stringify({ type, id })
  assert.equal(forwarded.method, 'POST')
  assert.equal(forwarded.raw, expectedRaw)
  assert.deepEqual(JSON.parse(forwarded.raw), { type, id })
  assert.equal(Object.keys(JSON.parse(forwarded.raw)).join(','), 'type,id')
  assert.equal(forwarded.raw.includes('user_id'), false)
  assert.equal(forwarded.raw.includes(String(USER_ID)), false)
  assert.equal(forwarded.raw.includes('trace_id'), false)
  assert.equal(forwarded.raw.includes(TRACE_ID), false)
  assert.equal(forwarded.raw.includes('score'), false)
  assert.equal(forwarded.raw.includes('strain'), false)
  assert.equal(forwarded.headers['x-hub-signature-256'], hubSignature(forwarded.raw))
  assert.match(forwarded.headers['content-type'], /^application\/json\b/)
}

async function captureLogs(fn) {
  const lines = []
  const orig = console.log
  console.log = (...args) => { lines.push(args.map(String).join(' ')) }
  try {
    const result = await fn()
    return { result, lines }
  } finally {
    console.log = orig
  }
}

describe('workout webhook forward', () => {
  before(async () => {
    server = await new Promise(resolve => {
      const listening = app.listen(0, '127.0.0.1', () => resolve(listening))
    })
    port = server.address().port
  })

  after(async () => {
    if (server) await new Promise(resolve => server.close(resolve))
  })

  it('forwards workout.updated as {type,id} with X-Hub-Signature-256 and waits for the downstream', async () => {
    await withStub((req, res) => {
      setTimeout(() => {
        res.writeHead(200, { 'Content-Type': 'application/json' })
        res.end('{"ok":true}')
      }, 200)
    }, async ({ url, requests }) => {
      await withEnv({
        ROUTINE_WEBHOOK_URL: url,
        ROUTINE_WEBHOOK_SECRET: ROUTINE_SECRET
      }, async () => {
        const raw = whoopBody('workout.updated')
        const started = Date.now()
        const { result, lines } = await captureLogs(() => postWebhook({ raw }))
        assert.ok(Date.now() - started >= 180)
        assert.equal(result.status, 200)
        assert.deepEqual(JSON.parse(result.body), { received: true })
        assertForwarded(requests, { type: 'workout.updated', id: WORKOUT_ID })

        const logged = lines.join('\n')
        assert.match(logged, new RegExp(`type=workout\\.updated id=${WORKOUT_ID}`))
        assert.equal(logged.includes(WHOOP_SECRET), false)
        assert.equal(logged.includes(ROUTINE_SECRET), false)
        assert.equal(logged.includes(url), false)
        assert.equal(logged.includes('127.0.0.1'), false)
        assert.equal(logged.includes(String(USER_ID)), false)
        assert.equal(logged.includes(TRACE_ID), false)
        assert.equal(logged.includes('strain'), false)
      })
    })
  })

  it('returns 401 and does not forward a bad signature', async () => {
    await withStub((req, res) => {
      res.writeHead(200)
      res.end('ok')
    }, async ({ url, requests }) => {
      await withEnv({
        ROUTINE_WEBHOOK_URL: url,
        ROUTINE_WEBHOOK_SECRET: ROUTINE_SECRET
      }, async () => {
        const raw = whoopBody('workout.updated')
        const timestamp = '1710000000000'
        const signature = webhookSignature(raw, timestamp).replace(/[A-Za-z0-9]/, ch => (ch === 'A' ? 'B' : 'A'))
        const res = await postWebhook({ raw, timestamp, signature })
        assert.equal(res.status, 401)
        assert.equal(JSON.parse(res.body).error, 'Invalid signature')
        assert.equal(requests.length, 0)
      })
    })
  })

  it('returns 401 and does not forward when the signature header is missing', async () => {
    await withStub((req, res) => {
      res.writeHead(200)
      res.end('ok')
    }, async ({ url, requests }) => {
      await withEnv({
        ROUTINE_WEBHOOK_URL: url,
        ROUTINE_WEBHOOK_SECRET: ROUTINE_SECRET
      }, async () => {
        const res = await postWebhook({ raw: whoopBody('workout.updated'), signature: null })
        assert.equal(res.status, 401)
        assert.equal(JSON.parse(res.body).error, 'Invalid signature')
        assert.equal(requests.length, 0)
      })
    })
  })

  it('returns 401 when the signature length does not match, instead of throwing', async () => {
    await withStub((req, res) => {
      res.writeHead(200)
      res.end('ok')
    }, async ({ url, requests }) => {
      await withEnv({
        ROUTINE_WEBHOOK_URL: url,
        ROUTINE_WEBHOOK_SECRET: ROUTINE_SECRET
      }, async () => {
        const res = await postWebhook({ raw: whoopBody('workout.updated'), signature: 'abc' })
        assert.equal(res.status, 401)
        assert.equal(JSON.parse(res.body).error, 'Invalid signature')
        assert.equal(requests.length, 0)
      })
    })
  })

  it('rejects without computing an HMAC when WHOOP_CLIENT_SECRET is unset', async () => {
    const orig = crypto.createHmac
    let calls = 0
    crypto.createHmac = function (...args) {
      calls += 1
      if (args[1] == null || args[1] === '') throw new Error('HMAC key must be set')
      return orig.apply(this, args)
    }
    try {
      await withStub((req, res) => {
        res.writeHead(200)
        res.end('ok')
      }, async ({ url, requests }) => {
        await withEnv({
          WHOOP_CLIENT_SECRET: null,
          ROUTINE_WEBHOOK_URL: url,
          ROUTINE_WEBHOOK_SECRET: ROUTINE_SECRET
        }, async () => {
          const res = await postWebhook({ raw: whoopBody('workout.updated'), signature: 'abc' })
          assert.equal(res.status, 401)
          assert.equal(JSON.parse(res.body).error, 'Invalid signature')
          assert.equal(calls, 0)
          assert.equal(requests.length, 0)
        })
      })
    } finally {
      crypto.createHmac = orig
    }
  })

  it('returns 503 and does not forward when ROUTINE_WEBHOOK_URL or ROUTINE_WEBHOOK_SECRET is unset', async () => {
    await withStub((req, res) => {
      res.writeHead(200)
      res.end('ok')
    }, async ({ url, requests }) => {
      const raw = whoopBody('workout.updated')
      const cases = [
        { ROUTINE_WEBHOOK_URL: null, ROUTINE_WEBHOOK_SECRET: ROUTINE_SECRET },
        { ROUTINE_WEBHOOK_URL: url, ROUTINE_WEBHOOK_SECRET: null },
        { ROUTINE_WEBHOOK_URL: '   ', ROUTINE_WEBHOOK_SECRET: ROUTINE_SECRET },
        { ROUTINE_WEBHOOK_URL: url, ROUTINE_WEBHOOK_SECRET: '' },
        { ROUTINE_WEBHOOK_URL: null, ROUTINE_WEBHOOK_SECRET: null }
      ]
      for (const env of cases) {
        await withEnv(env, async () => {
          const res = await postWebhook({ raw })
          assert.equal(res.status, 503)
          assert.equal(JSON.parse(res.body).error, 'Downstream webhook is not configured')
          assert.equal(res.body.includes(url), false)
          assert.equal(res.body.includes(ROUTINE_SECRET), false)
        })
      }
      assert.equal(requests.length, 0)
    })
  })

  it('returns 502 when the downstream responds with 500', async () => {
    await withStub((req, res) => {
      res.writeHead(500, { 'Content-Type': 'application/json' })
      res.end('{"error":"nope"}')
    }, async ({ url, requests }) => {
      await withEnv({
        ROUTINE_WEBHOOK_URL: url,
        ROUTINE_WEBHOOK_SECRET: ROUTINE_SECRET
      }, async () => {
        const res = await postWebhook({ raw: whoopBody('workout.updated') })
        assert.equal(res.status, 502)
        assert.equal(JSON.parse(res.body).error, 'Downstream webhook failed')
        assertForwarded(requests, { type: 'workout.updated', id: WORKOUT_ID })
      })
    })
  })

  it('returns 502 when the downstream times out', { timeout: 15000 }, async () => {
    await withStub(() => {}, async ({ url, requests }) => {
      await withEnv({
        ROUTINE_WEBHOOK_URL: url,
        ROUTINE_WEBHOOK_SECRET: ROUTINE_SECRET
      }, async () => {
        const started = Date.now()
        const res = await postWebhook({ raw: whoopBody('workout.updated') })
        const elapsed = Date.now() - started
        assert.equal(res.status, 502)
        assert.equal(JSON.parse(res.body).error, 'Downstream webhook failed')
        assert.ok(elapsed >= 4500, `elapsed ${elapsed}ms`)
        assert.ok(elapsed < 12000, `elapsed ${elapsed}ms`)
        assertForwarded(requests, { type: 'workout.updated', id: WORKOUT_ID })
      })
    })
  })

  it('acknowledges a non-workout event with 200 and does not forward it', async () => {
    await withStub((req, res) => {
      res.writeHead(200)
      res.end('ok')
    }, async ({ url, requests }) => {
      await withEnv({
        ROUTINE_WEBHOOK_URL: url,
        ROUTINE_WEBHOOK_SECRET: ROUTINE_SECRET
      }, async () => {
        for (const type of ['sleep.updated', 'recovery.updated', 'workout.deleted']) {
          const res = await postWebhook({ raw: whoopBody(type) })
          assert.equal(res.status, 200, type)
          assert.deepEqual(JSON.parse(res.body), { received: true })
        }
        assert.equal(requests.length, 0)
      })
    })
  })

  it('does not forward an id that is not a short token', async () => {
    await withStub((req, res) => {
      res.writeHead(200)
      res.end('ok')
    }, async ({ url, requests }) => {
      await withEnv({
        ROUTINE_WEBHOOK_URL: url,
        ROUTINE_WEBHOOK_SECRET: ROUTINE_SECRET
      }, async () => {
        const badIds = [
          '',
          ' ',
          'not an id',
          'id/with/slash',
          '../etc',
          'line\nbreak',
          'a'.repeat(129),
          1043,
          null
        ]
        for (const id of badIds) {
          const raw = JSON.stringify({
            user_id: USER_ID,
            id,
            type: 'workout.updated',
            trace_id: TRACE_ID
          })
          const res = await postWebhook({ raw })
          assert.equal(res.status, 400, JSON.stringify(id))
          assert.equal(JSON.parse(res.body).error, 'Invalid id')
        }
        const omitted = JSON.stringify({ user_id: USER_ID, type: 'workout.updated', trace_id: TRACE_ID })
        const missing = await postWebhook({ raw: omitted })
        assert.equal(missing.status, 400)
        assert.equal(requests.length, 0)
      })
    })
  })
})
