const express = require('express')
const {
  connect, authUrl, callback, status,
  profile, recovery, cycles, sleep, workouts, body
} = require('../controllers/whoop')
const { receive } = require('../controllers/webhook')
const { getData } = require('../controllers/dashboard')
const { requireAuth } = require('../middleware/auth')

const router = express.Router()

router.get('/connect', requireAuth, connect)
router.get('/auth-url', requireAuth, authUrl)
router.get('/callback', callback)
router.get('/status', requireAuth, status)
router.get('/profile', requireAuth, profile)
router.get('/recovery', requireAuth, recovery)
router.get('/cycles', requireAuth, cycles)
router.get('/sleep', requireAuth, sleep)
router.get('/workouts', requireAuth, workouts)
router.get('/body', requireAuth, body)
router.post('/webhook', receive)
router.get('/dashboard/data', requireAuth, getData)

module.exports = router
