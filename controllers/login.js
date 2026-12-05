const fs = require('fs')
const path = require('path')
const {
  apiKey,
  timingSafeEqualString,
  setSessionCookie,
  clearSessionCookie,
  UNCONFIGURED
} = require('../middleware/auth')

const template = fs.readFileSync(path.join(__dirname, '../views/login.html'), 'utf8')

function renderLogin(errorText) {
  const block = errorText ? `<p class="login-error">${errorText}</p>` : ''
  return template.replace('<!-- ERROR -->', block)
}

function sendLogin(res, status, errorText) {
  res.set('Cache-Control', 'private, no-store')
  res.status(status).type('html').send(renderLogin(errorText))
}

exports.page = (req, res) => {
  sendLogin(res, 200, '')
}

exports.submit = (req, res) => {
  const key = apiKey()
  if (!key) {
    return sendLogin(res, 503, UNCONFIGURED)
  }

  const provided = req.body && typeof req.body.key === 'string' ? req.body.key : ''
  if (!timingSafeEqualString(provided, key)) {
    return sendLogin(res, 401, 'That key is not valid.')
  }

  setSessionCookie(res)
  res.set('Cache-Control', 'private, no-store')
  res.redirect(302, '/')
}

exports.logout = (req, res) => {
  clearSessionCookie(res)
  res.set('Cache-Control', 'private, no-store')
  res.redirect(302, '/login')
}
