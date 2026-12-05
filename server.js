const path = require('path')
const dotenv = require('dotenv')
dotenv.config()

const express = require('express')
const db = require('./config/db')
const whoopRouter = require('./routers/whoop')
const { getData: getRoomData } = require('./controllers/room')
const { requireAuth } = require('./middleware/auth')
const login = require('./controllers/login')

const app = express()
const viewsDir = path.join(__dirname, 'views')
const publicDir = path.join(__dirname, 'public')

app.use((req, res, next) => {
  let raw = ''
  req.on('data', chunk => { raw += chunk })
  req.on('end', () => { req.rawBody = raw })
  next()
})
app.use(express.json())
app.use(express.urlencoded({ extended: false }))

app.get('/login', login.page)
app.post('/login', login.submit)
app.get('/logout', login.logout)

app.get('/new/data', requireAuth, getRoomData)
app.get('/new', requireAuth, (req, res) => {
  res.set('Cache-Control', 'private, no-store')
  res.sendFile(path.join(viewsDir, 'mock.html'))
})

// Vercel serves public/ from the CDN and ignores express.static, so the
// private pages live in views/ and are only sent by these routes.
app.get('/', requireAuth, (req, res) => {
  res.set('Cache-Control', 'private, no-store')
  res.sendFile(path.join(viewsDir, 'index.html'))
})

app.use(express.static(publicDir))

app.get('/style.css', (req, res) => {
  res.sendFile(path.join(publicDir, 'style.css'))
})
app.get('/mock.css', (req, res) => {
  res.sendFile(path.join(publicDir, 'mock.css'))
})
app.get('/room.js', (req, res) => {
  res.type('application/javascript')
  res.sendFile(path.join(publicDir, 'room.js'))
})

app.use('/whoop', whoopRouter)

if (process.env.NODE_ENV !== 'test') {
  db.sync().catch(err => console.error('DB sync error:', err))
}

if (require.main === module) {
  const PORT = process.env.PORT || 3333
  app.listen(PORT, () => console.log(`Whoop server running on port ${PORT}`))
}

module.exports = app
