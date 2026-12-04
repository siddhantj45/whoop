const crypto = require('crypto')

const SESSION_COOKIE = 'wsess'
const STATE_COOKIE = 'woauth'
const SESSION_MAX_AGE_SECONDS = 90 * 24 * 60 * 60
const STATE_MAX_AGE_SECONDS = 10 * 60

const UNCONFIGURED = 'Dashboard authentication is not configured. Set the DASHBOARD_API_KEY environment variable.'

function apiKey() {
  const key = process.env.DASHBOARD_API_KEY
  if (typeof key !== 'string' || key.length === 0) return null
  return key
}

// Hash both sides so timingSafeEqual always sees equal-length buffers,
// including when the supplied bearer token length differs from the key.
function timingSafeEqualString(left, right) {
  const a = crypto.createHash('sha256').update(String(left), 'utf8').digest()
  const b = crypto.createHash('sha256').update(String(right), 'utf8').digest()
  return crypto.timingSafeEqual(a, b)
}

function parseCookies(header) {
  const out = {}
  if (!header || typeof header !== 'string') return out
  for (const part of header.split(';')) {
    const idx = part.indexOf('=')
    if (idx === -1) continue
    const name = part.slice(0, idx).trim()
    if (!name) continue
    let value = part.slice(idx + 1).trim()
    if (value.startsWith('"') && value.endsWith('"') && value.length >= 2) {
      value = value.slice(1, -1)
    }
    try {
      value = decodeURIComponent(value)
    } catch {
      // Keep the raw value when it is not percent-encoded.
    }
    out[name] = value
  }
  return out
}

function sessionValue(expiresAtMs, key = apiKey()) {
  const exp = String(expiresAtMs)
  const mac = crypto.createHmac('sha256', key).update(exp).digest('hex')
  return `${exp}.${mac}`
}

// Cookie value is "<expiry ms>.<hmac-sha256 hex of that expiry>".
// The HMAC key is DASHBOARD_API_KEY, so rotating the key invalidates every session.
function readSession(value, key = apiKey()) {
  if (!key || typeof value !== 'string') return null
  const dot = value.indexOf('.')
  if (dot <= 0) return null
  const exp = value.slice(0, dot)
  const mac = value.slice(dot + 1)
  if (!/^\d{1,15}$/.test(exp)) return null
  const expected = crypto.createHmac('sha256', key).update(exp).digest('hex')
  if (!timingSafeEqualString(mac, expected)) return null
  const expiresAt = Number(exp)
  if (expiresAt <= Date.now()) return null
  return expiresAt
}

function cookieBase() {
  return { httpOnly: true, secure: true, sameSite: 'lax' }
}

function setSessionCookie(res) {
  const key = apiKey()
  if (!key) return
  const expiresAt = Date.now() + SESSION_MAX_AGE_SECONDS * 1000
  res.cookie(SESSION_COOKIE, sessionValue(expiresAt, key), {
    ...cookieBase(),
    path: '/',
    maxAge: SESSION_MAX_AGE_SECONDS * 1000
  })
}

function clearSessionCookie(res) {
  res.clearCookie(SESSION_COOKIE, { ...cookieBase(), path: '/' })
}

function setOAuthStateCookie(res, state) {
  res.cookie(STATE_COOKIE, state, {
    ...cookieBase(),
    path: '/whoop/callback',
    maxAge: STATE_MAX_AGE_SECONDS * 1000
  })
}

function clearOAuthStateCookie(res) {
  res.clearCookie(STATE_COOKIE, { ...cookieBase(), path: '/whoop/callback' })
}

function oauthStateMatches(req, queryState) {
  if (typeof queryState !== 'string' || queryState.length === 0) return false
  const expected = parseCookies(req.headers.cookie)[STATE_COOKIE]
  if (typeof expected !== 'string' || expected.length === 0) return false
  return timingSafeEqualString(queryState, expected)
}

function bearerMatches(req, key) {
  const header = req.headers.authorization
  if (typeof header !== 'string') return false
  const match = header.match(/^Bearer\s+(.+)$/i)
  if (!match) return false
  return timingSafeEqualString(match[1].trim(), key)
}

function pagePath(req) {
  return String(req.originalUrl || req.url || '').split('?')[0]
}

function wantsLoginRedirect(req) {
  if (req.method !== 'GET') return false
  const path = pagePath(req)
  return path === '/' || path === '/new'
}

function requireAuth(req, res, next) {
  const key = apiKey()
  if (!key) {
    res.set('Cache-Control', 'private, no-store')
    return res.status(503).json({ error: UNCONFIGURED })
  }

  const cookies = parseCookies(req.headers.cookie)
  if (bearerMatches(req, key) || readSession(cookies[SESSION_COOKIE], key)) {
    return next()
  }

  res.set('Cache-Control', 'private, no-store')
  if (wantsLoginRedirect(req)) {
    return res.redirect(302, '/login')
  }
  return res.status(401).json({ error: 'Unauthorized' })
}

module.exports = {
  SESSION_COOKIE,
  STATE_COOKIE,
  SESSION_MAX_AGE_SECONDS,
  STATE_MAX_AGE_SECONDS,
  UNCONFIGURED,
  apiKey,
  timingSafeEqualString,
  parseCookies,
  sessionValue,
  readSession,
  setSessionCookie,
  clearSessionCookie,
  setOAuthStateCookie,
  clearOAuthStateCookie,
  oauthStateMatches,
  requireAuth
}
