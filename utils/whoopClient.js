const axios = require('axios')
const WhoopToken = require('../models/WhoopToken')

const WHOOP_BASE = 'https://api.prod.whoop.com/developer'
const TOKEN_URL = 'https://api.prod.whoop.com/oauth/oauth2/token'

let refreshPromise = null

async function doRefresh(token) {
  const params = new URLSearchParams({
    grant_type: 'refresh_token',
    refresh_token: token.refreshToken,
    client_id: process.env.WHOOP_CLIENT_ID,
    client_secret: process.env.WHOOP_CLIENT_SECRET,
    scope: 'offline'
  })

  const { data } = await axios.post(TOKEN_URL, params.toString(), {
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' }
  })

  await token.update({
    accessToken: data.access_token,
    refreshToken: data.refresh_token,
    expiresAt: new Date(Date.now() + data.expires_in * 1000),
    scope: data.scope
  })

  return data.access_token
}

async function getValidToken() {
  const token = await WhoopToken.findOne({ order: [['createdAt', 'DESC']] })
  if (!token) throw new Error('Whoop not connected. Visit /whoop/connect to authorize.')

  if (Date.now() < new Date(token.expiresAt).getTime()) {
    return token.accessToken
  }

  if (!token.refreshToken) throw new Error('No refresh token. Re-authorize at /whoop/connect.')

  // Serialize concurrent refresh attempts — WHOOP rotating tokens invalidate
  // the refresh token on first use, so only one refresh can succeed at a time.
  if (!refreshPromise) {
    refreshPromise = doRefresh(token).finally(() => { refreshPromise = null })
  }

  return refreshPromise
}

function retryDelayMs(err, attempt) {
  const headers = err.response?.headers || {}
  const retryAfter = Number(headers['retry-after'] || headers['x-ratelimit-reset'])
  if (Number.isFinite(retryAfter) && retryAfter > 0) {
    return Math.min(retryAfter, 5) * 1000
  }
  return Math.min(250 * (2 ** attempt), 2000)
}

async function whoopGet(path, params = {}) {
  const accessToken = await getValidToken()
  let attempt = 0
  while (true) {
    try {
      const { data } = await axios.get(`${WHOOP_BASE}${path}`, {
        headers: { Authorization: `Bearer ${accessToken}` },
        params
      })
      return data
    } catch (err) {
      if (err.response?.status !== 429 || attempt >= 3) throw err
      await new Promise(resolve => setTimeout(resolve, retryDelayMs(err, attempt)))
      attempt += 1
    }
  }
}

module.exports = { whoopGet }
