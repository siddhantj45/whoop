process.env.NODE_ENV = 'test'
process.env.DATABASE_URL = process.env.DATABASE_URL || 'postgres://127.0.0.1:5432/whoop'
process.env.DASHBOARD_API_KEY = 'test-dashboard-key'
process.env.WHOOP_CLIENT_ID = process.env.WHOOP_CLIENT_ID || 'test-client-id'
process.env.WHOOP_CLIENT_SECRET = process.env.WHOOP_CLIENT_SECRET || 'test-client-secret'
process.env.WHOOP_REDIRECT_URI = process.env.WHOOP_REDIRECT_URI || 'http://127.0.0.1:3333/whoop/callback'
// Keep this file from posting workout events at a developer .env downstream.
process.env.ROUTINE_WEBHOOK_URL = ''
process.env.ROUTINE_WEBHOOK_SECRET = ''

const { describe, it, before, after } = require('node:test')
const assert = require('node:assert/strict')
const crypto = require('crypto')
const fs = require('fs')
const http = require('http')
const path = require('path')
const axios = require('axios')
const WhoopToken = require('../models/WhoopToken')
const app = require('../server')

const KEY = process.env.DASHBOARD_API_KEY
const SECRET = process.env.WHOOP_CLIENT_SECRET
const NINETY_DAYS = 90 * 24 * 60 * 60

const protectedApi = [
  '/whoop/dashboard/data',
  '/whoop/profile',
  '/whoop/recovery',
  '/whoop/cycles',
  '/whoop/sleep',
  '/whoop/workouts',
  '/whoop/body',
  '/whoop/status',
  '/whoop/auth-url',
  '/whoop/connect',
  '/new/data'
]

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

function setCookieLines(res) {
  const raw = res.headers['set-cookie']
  if (!raw) return []
  return Array.isArray(raw) ? raw : [raw]
}

function cookiePair(res, name) {
  return setCookieLines(res).find(line => line.startsWith(`${name}=`)) || null
}

function cookieValue(res, name) {
  const pair = cookiePair(res, name)
  if (!pair) return null
  const raw = pair.split(';')[0].slice(name.length + 1)
  return decodeURIComponent(raw)
}

function signSession(exp, key = KEY) {
  const mac = crypto.createHmac('sha256', key).update(String(exp)).digest('hex')
  return `${exp}.${mac}`
}

function bearer(key = KEY) {
  return { Authorization: `Bearer ${key}` }
}

function formBody(key) {
  return new URLSearchParams({ key }).toString()
}

async function postLogin(key) {
  const body = formBody(key)
  return request({
    method: 'POST',
    path: '/login',
    headers: {
      'Content-Type': 'application/x-www-form-urlencoded',
      'Content-Length': Buffer.byteLength(body)
    },
    body
  })
}

function webhookSignature(raw, timestamp, secret = SECRET) {
  return crypto.createHmac('sha256', secret).update(timestamp + raw).digest('base64')
}

async function postWebhook({ raw, timestamp, signature, extraHeaders = {} }) {
  return request({
    method: 'POST',
    path: '/whoop/webhook',
    headers: {
      'Content-Type': 'application/json',
      'Content-Length': Buffer.byteLength(raw),
      'x-whoop-signature-timestamp': timestamp,
      'x-whoop-signature': signature,
      ...extraHeaders
    },
    body: raw
  })
}

async function withTokenSpies(fn) {
  const calls = []
  const orig = {
    destroy: WhoopToken.destroy,
    create: WhoopToken.create,
    post: axios.post
  }
  WhoopToken.destroy = async () => { calls.push('destroy') }
  WhoopToken.create = async () => { calls.push('create') }
  axios.post = async () => {
    calls.push('axios')
    throw new Error('token exchange should not run')
  }
  try {
    await fn(calls)
  } finally {
    WhoopToken.destroy = orig.destroy
    WhoopToken.create = orig.create
    axios.post = orig.post
  }
}

describe('dashboard auth', () => {
  before(async () => {
    server = await new Promise(resolve => {
      const listening = app.listen(0, '127.0.0.1', () => resolve(listening))
    })
    port = server.address().port
  })

  after(async () => {
    if (server) await new Promise(resolve => server.close(resolve))
  })

  it('keeps private HTML out of public/ and includes views in the Vercel bundle', () => {
    const root = path.join(__dirname, '..')
    assert.equal(fs.existsSync(path.join(root, 'public/index.html')), false)
    assert.equal(fs.existsSync(path.join(root, 'public/mock.html')), false)
    assert.equal(fs.existsSync(path.join(root, 'views/index.html')), true)
    assert.equal(fs.existsSync(path.join(root, 'views/mock.html')), true)
    const vercel = JSON.parse(fs.readFileSync(path.join(root, 'vercel.json'), 'utf8'))
    assert.match(vercel.functions['server.js'].includeFiles, /views\/\*\*/)
    const rewrites = vercel.rewrites || []
    assert.equal(rewrites.some(rule => String(rule.destination || '').includes('mock.html')), false)
    const readme = fs.readFileSync(path.join(root, 'README.md'), 'utf8')
    assert.match(readme, /DASHBOARD_API_KEY/)
  })

  it('returns 401 for protected API routes without credentials', async () => {
    for (const urlPath of protectedApi) {
      const res = await request({ path: urlPath, headers: { Accept: 'text/html,application/json' } })
      assert.equal(res.status, 401, urlPath)
      assert.equal(JSON.parse(res.body).error, 'Unauthorized')
    }
  })

  it('redirects HTML pages to /login when the session cookie is missing', async () => {
    for (const urlPath of ['/', '/new']) {
      const res = await request({ path: urlPath })
      assert.equal(res.status, 302, urlPath)
      assert.equal(res.headers.location, '/login')
    }
  })

  it('serves the login form and public assets without auth', async () => {
    const login = await request({ path: '/login' })
    assert.equal(login.status, 200)
    assert.match(login.body, /type="password"/)
    assert.match(login.body, /name="key"/)
    assert.match(login.body, /\/style\.css/)

    const css = await request({ path: '/style.css' })
    assert.equal(css.status, 200)
    assert.match(css.body, /--bg/)
  })

  it('rejects a wrong or short bearer token', async () => {
    const wrong = await request({ path: '/whoop/auth-url', headers: bearer('not-the-key') })
    assert.equal(wrong.status, 401)
    const short = await request({ path: '/whoop/profile', headers: bearer('x') })
    assert.equal(short.status, 401)
    assert.equal(JSON.parse(short.body).error, 'Unauthorized')
  })

  it('returns 200 for a bearer token', async () => {
    const api = await request({ path: '/whoop/auth-url', headers: bearer() })
    assert.equal(api.status, 200)
    const payload = JSON.parse(api.body)
    assert.match(payload.url, /^https:\/\/api\.prod\.whoop\.com\/oauth\/oauth2\/auth\?/)
    assert.ok(new URL(payload.url).searchParams.get('state'))

    const home = await request({ path: '/', headers: bearer() })
    assert.equal(home.status, 200)
    assert.match(home.body, /<title>WHOOP<\/title>/)

    const room = await request({ path: '/new', headers: bearer() })
    assert.equal(room.status, 200)
    assert.match(room.body, /<title>Room<\/title>/)
  })

  it('returns 200 for a valid session cookie and rejects tampered or expired cookies', async () => {
    const loggedIn = await postLogin(KEY)
    assert.equal(loggedIn.status, 302)
    assert.equal(loggedIn.headers.location, '/')
    const sessionLine = cookiePair(loggedIn, 'wsess')
    assert.ok(sessionLine)
    assert.match(sessionLine, /HttpOnly/)
    assert.match(sessionLine, /Secure/)
    assert.match(sessionLine, /SameSite=Lax/)
    assert.match(sessionLine, /Path=\//)
    assert.match(sessionLine, new RegExp(`Max-Age=${NINETY_DAYS}`))

    const value = cookieValue(loggedIn, 'wsess')
    const [exp, mac] = value.split('.')
    assert.equal(mac, crypto.createHmac('sha256', KEY).update(exp).digest('hex'))
    assert.ok(Math.abs(Number(exp) - (Date.now() + NINETY_DAYS * 1000)) < 5000)

    const authed = await request({ path: '/whoop/auth-url', headers: { Cookie: `wsess=${value}` } })
    assert.equal(authed.status, 200)
    const home = await request({ path: '/', headers: { Cookie: `wsess=${value}` } })
    assert.equal(home.status, 200)
    assert.match(home.body, /<title>WHOOP<\/title>/)

    const tamperedMac = mac.slice(0, -1) + (mac.endsWith('a') ? 'b' : 'a')
    const tampered = await request({
      path: '/whoop/dashboard/data',
      headers: { Cookie: `wsess=${exp}.${tamperedMac}` }
    })
    assert.equal(tampered.status, 401)

    const tamperedPage = await request({
      path: '/',
      headers: { Cookie: `wsess=${exp}.${tamperedMac}` }
    })
    assert.equal(tamperedPage.status, 302)
    assert.equal(tamperedPage.headers.location, '/login')

    const expiredValue = signSession(Date.now() - 1000)
    const expired = await request({
      path: '/whoop/status',
      headers: { Cookie: `wsess=${expiredValue}` }
    })
    assert.equal(expired.status, 401)

    const wrongKey = signSession(Date.now() + 60_000, 'some-other-key')
    const rotated = await request({
      path: '/new/data',
      headers: { Cookie: `wsess=${wrongKey}` }
    })
    assert.equal(rotated.status, 401)
  })

  it('rejects a bad login and clears the session on logout', async () => {
    const bad = await postLogin('nope')
    assert.equal(bad.status, 401)
    assert.equal(cookiePair(bad, 'wsess'), null)
    assert.match(bad.body, /not valid/)

    const empty = await postLogin('')
    assert.equal(empty.status, 401)

    const loggedIn = await postLogin(KEY)
    const value = cookieValue(loggedIn, 'wsess')
    const out = await request({ path: '/logout', headers: { Cookie: `wsess=${value}` } })
    assert.equal(out.status, 302)
    assert.equal(out.headers.location, '/login')
    const cleared = cookiePair(out, 'wsess')
    assert.ok(cleared)
    assert.match(cleared, /Expires=/i)

    const afterLogout = await request({ path: '/' })
    assert.equal(afterLogout.status, 302)
    assert.equal(afterLogout.headers.location, '/login')
  })

  it('fails closed with 503 when DASHBOARD_API_KEY is unset, and leaves the webhook alone', async () => {
    const saved = process.env.DASHBOARD_API_KEY
    delete process.env.DASHBOARD_API_KEY
    try {
      const api = await request({ path: '/whoop/dashboard/data', headers: bearer(saved) })
      assert.equal(api.status, 503)
      assert.match(JSON.parse(api.body).error, /DASHBOARD_API_KEY/)

      const home = await request({ path: '/' })
      assert.equal(home.status, 503)
      assert.match(home.body, /DASHBOARD_API_KEY/)

      const room = await request({ path: '/new' })
      assert.equal(room.status, 503)

      const login = await postLogin('anything')
      assert.equal(login.status, 503)
      assert.match(login.body, /DASHBOARD_API_KEY/)

      // sleep.updated is acknowledged and not forwarded, so a missing
      // dashboard key still returns 200 with no ROUTINE_WEBHOOK_* config.
      const raw = JSON.stringify({ type: 'sleep.updated', id: 'abc', user_id: 1, trace_id: 't' })
      const timestamp = String(Date.now())
      const signed = await postWebhook({
        raw,
        timestamp,
        signature: webhookSignature(raw, timestamp)
      })
      assert.equal(signed.status, 200)
      assert.deepEqual(JSON.parse(signed.body), { received: true })
    } finally {
      process.env.DASHBOARD_API_KEY = saved
    }
  })

  it('accepts a signed webhook without the dashboard key and rejects a bad signature', async () => {
    const raw = JSON.stringify({ type: 'recovery.updated', id: '1', user_id: 2, trace_id: 'trace' })
    const timestamp = '1710000000'
    const ok = await postWebhook({
      raw,
      timestamp,
      signature: webhookSignature(raw, timestamp),
      extraHeaders: { Authorization: 'Bearer not-the-dashboard-key' }
    })
    assert.equal(ok.status, 200)
    assert.deepEqual(JSON.parse(ok.body), { received: true })

    const flipped = webhookSignature(raw, timestamp).replace(/[A-Za-z0-9]/, ch => (ch === 'A' ? 'B' : 'A'))
    const bad = await postWebhook({ raw, timestamp, signature: flipped })
    assert.equal(bad.status, 401)
    assert.equal(JSON.parse(bad.body).error, 'Invalid signature')
  })

  it('sets an OAuth state cookie on connect and rejects a bad callback state before writing tokens', async () => {
    const connect = await request({ path: '/whoop/connect', headers: bearer() })
    assert.equal(connect.status, 302)
    const location = new URL(connect.headers.location)
    const state = location.searchParams.get('state')
    assert.ok(state)
    assert.equal(cookieValue(connect, 'woauth'), state)
    const stateLine = cookiePair(connect, 'woauth')
    assert.match(stateLine, /HttpOnly/)
    assert.match(stateLine, /Secure/)
    assert.match(stateLine, /SameSite=Lax/)
    assert.match(stateLine, /Path=\/whoop\/callback/)
    assert.match(stateLine, /Max-Age=600/)

    const locked = await request({ path: '/whoop/connect' })
    assert.equal(locked.status, 401)
    assert.equal(locked.headers.location, undefined)

    await withTokenSpies(async calls => {
      const missing = await request({ path: '/whoop/callback?code=abc&state=nope' })
      assert.equal(missing.status, 400)
      assert.equal(JSON.parse(missing.body).error, 'Invalid OAuth state')

      const mismatch = await request({
        path: '/whoop/callback?code=abc&state=attacker',
        headers: { Cookie: `woauth=${state}` }
      })
      assert.equal(mismatch.status, 400)
      assert.equal(JSON.parse(mismatch.body).error, 'Invalid OAuth state')

      const matched = await request({
        path: `/whoop/callback?state=${encodeURIComponent(state)}`,
        headers: { Cookie: `woauth=${state}` }
      })
      assert.equal(matched.status, 400)
      assert.equal(JSON.parse(matched.body).error, 'No authorization code received')
      assert.deepEqual(calls, [])
    })
  })
})
