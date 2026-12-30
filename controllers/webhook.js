const crypto = require('crypto')

// WHOOP v2 event types that are posted downstream. Anything else is
// acknowledged and not forwarded.
const FORWARD_TYPES = new Set(['workout.updated'])
const FORWARD_TIMEOUT_MS = 5000
const ID_PATTERN = /^[A-Za-z0-9-]{1,128}$/

function safeLog(value) {
  if (typeof value !== 'string' || value.length === 0 || value.length > 128) return '-'
  if (!/^[A-Za-z0-9._-]+$/.test(value)) return '-'
  return value
}

function validateSignature(req) {
  try {
    const secret = process.env.WHOOP_CLIENT_SECRET
    if (typeof secret !== 'string' || secret.length === 0) return false

    const timestamp = req.headers['x-whoop-signature-timestamp']
    const signature = req.headers['x-whoop-signature']
    if (typeof timestamp !== 'string' || timestamp.length === 0) return false
    if (typeof signature !== 'string' || signature.length === 0) return false

    const rawBody = typeof req.rawBody === 'string' ? req.rawBody : ''
    const computed = crypto
      .createHmac('sha256', secret)
      .update(timestamp + rawBody)
      .digest('base64')

    const computedBuf = Buffer.from(computed)
    const signatureBuf = Buffer.from(signature)
    if (computedBuf.length !== signatureBuf.length) return false
    return crypto.timingSafeEqual(computedBuf, signatureBuf)
  } catch {
    return false
  }
}

function isForwardableId(id) {
  return typeof id === 'string' && ID_PATTERN.test(id)
}

function downstreamTarget() {
  const url = typeof process.env.ROUTINE_WEBHOOK_URL === 'string'
    ? process.env.ROUTINE_WEBHOOK_URL.trim()
    : ''
  const secret = process.env.ROUTINE_WEBHOOK_SECRET
  if (!url || typeof secret !== 'string' || secret.length === 0) return null
  return { url, secret }
}

async function forwardEvent(target, payload) {
  const body = Buffer.from(JSON.stringify({ type: payload.type, id: payload.id }), 'utf8')
  const signature = crypto.createHmac('sha256', target.secret).update(body).digest('hex')
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), FORWARD_TIMEOUT_MS)
  try {
    const response = await fetch(target.url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Hub-Signature-256': `sha256=${signature}`
      },
      body,
      redirect: 'manual',
      signal: controller.signal
    })
    await response.arrayBuffer().catch(() => {})
    return response.status
  } finally {
    clearTimeout(timer)
  }
}

exports.receive = async (req, res) => {
  if (!validateSignature(req)) {
    return res.status(401).json({ error: 'Invalid signature' })
  }

  const type = req.body && req.body.type
  const id = req.body && req.body.id
  console.log(`[webhook] type=${safeLog(type)} id=${safeLog(id)}`)

  if (typeof type !== 'string' || !FORWARD_TYPES.has(type)) {
    return res.status(200).json({ received: true })
  }

  const target = downstreamTarget()
  if (!target) {
    return res.status(503).json({ error: 'Downstream webhook is not configured' })
  }

  if (!isForwardableId(id)) {
    return res.status(400).json({ error: 'Invalid id' })
  }

  try {
    const status = await forwardEvent(target, { type, id })
    if (status >= 200 && status < 300) {
      return res.status(200).json({ received: true })
    }
    console.log(`[webhook] forward failed status=${status} type=${safeLog(type)} id=${safeLog(id)}`)
    return res.status(502).json({ error: 'Downstream webhook failed' })
  } catch (err) {
    const timedOut = err && (err.name === 'AbortError' || err.name === 'TimeoutError')
    console.log(`[webhook] forward ${timedOut ? 'timeout' : 'error'} type=${safeLog(type)} id=${safeLog(id)}`)
    return res.status(502).json({ error: 'Downstream webhook failed' })
  }
}
