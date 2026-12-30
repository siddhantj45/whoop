process.env.DATABASE_URL = process.env.DATABASE_URL || 'postgres://127.0.0.1:5432/whoop'

const { describe, it, beforeEach, afterEach } = require('node:test')
const assert = require('node:assert/strict')
const whoopClient = require('../utils/whoopClient')
const {
  getData,
  collectionWindows,
  fetchAll,
  mapSleep,
  mapSleeps,
  mapRecovery,
  mapRecoveries,
  mapCycles
} = require('../controllers/dashboard')

const sleepKeys = [
  'date', 'durationHours', 'performance', 'efficiency', 'rem', 'deepSleep',
  'light', 'respiratoryRate', 'end', 'id', 'nap', 'scoreState'
]
const recoveryKeys = ['date', 'score', 'hrv', 'rhr', 'spo2', 'id']
const cycleKeys = ['date', 'strain', 'avgHr', 'kj']

const scoredSleep = {
  id: 'a1b2c3d4-1111-4222-8333-abcdefabcdef',
  start: '2026-03-02T04:10:00.000Z',
  end: '2026-03-02T12:05:00.000Z',
  nap: false,
  score_state: 'SCORED',
  score: {
    stage_summary: {
      total_in_bed_time_milli: 28500000,
      total_awake_time_milli: 1800000,
      total_rem_sleep_time_milli: 5400000,
      total_slow_wave_sleep_time_milli: 7200000,
      total_light_sleep_time_milli: 14400000
    },
    sleep_performance_percentage: 88,
    sleep_efficiency_percentage: 93.2,
    respiratory_rate: 14.6
  }
}

const scoredRecovery = {
  cycle_id: 93845,
  sleep_id: 'a1b2c3d4-1111-4222-8333-abcdefabcdef',
  created_at: '2026-03-02T12:10:00.000Z',
  score_state: 'SCORED',
  score: {
    recovery_score: 71,
    hrv_rmssd_milli: 64.2,
    resting_heart_rate: 52,
    spo2_percentage: 96.4
  }
}

const scoredCycle = {
  id: 93845,
  start: '2026-03-02T12:05:00.000Z',
  score: {
    strain: 12.4,
    average_heart_rate: 68,
    kilojoule: 8450.2
  }
}

function mockRes() {
  return {
    statusCode: 200,
    headers: {},
    body: null,
    set(key, value) {
      this.headers[key] = value
      return this
    },
    status(code) {
      this.statusCode = code
      return this
    },
    json(payload) {
      this.body = payload
      return this
    }
  }
}

describe('dashboard collection windows', () => {
  const now = Date.parse('2026-12-30T04:08:00.000Z')

  it('keeps the short default windows when since is omitted', () => {
    const windows = collectionWindows(undefined, now)
    assert.equal(windows.workoutStart, '2026-12-29T04:08:00.000Z')
    assert.equal(windows.sleepStart, '2026-12-28T16:08:00.000Z')
  })

  it('uses a historical since for sleep, recovery, cycle, and workout', () => {
    const windows = collectionWindows('2026-01-30T00:00:00Z', now)
    assert.equal(windows.workoutStart, '2026-01-30T00:00:00.000Z')
    assert.equal(windows.sleepStart, '2026-01-30T00:00:00.000Z')
  })

  it('keeps a 36h sleep lookback when since is local midnight', () => {
    const windows = collectionWindows('2026-12-30T00:00:00.000Z', now)
    assert.equal(windows.workoutStart, '2026-12-30T00:00:00.000Z')
    assert.equal(windows.sleepStart, '2026-12-28T16:08:00.000Z')
  })
})

describe('dashboard sleep recovery and cycle mapping', () => {
  it('appends calendar fields without changing existing sleep fields', () => {
    const mapped = mapSleep(scoredSleep)
    assert.deepEqual(Object.keys(mapped), sleepKeys)
    assert.equal(mapped.date, '2026-03-02T04:10:00.000Z')
    assert.equal(mapped.durationHours, '7.4')
    assert.equal(mapped.performance, 88)
    assert.equal(mapped.efficiency, 93.2)
    assert.equal(mapped.rem, '1.50')
    assert.equal(mapped.deepSleep, '2.00')
    assert.equal(mapped.light, '4.00')
    assert.equal(mapped.respiratoryRate, 14.6)
    assert.equal(mapped.end, '2026-03-02T12:05:00.000Z')
    assert.equal(mapped.id, scoredSleep.id)
    assert.equal(mapped.nap, false)
    assert.equal(mapped.scoreState, 'SCORED')
  })

  it('marks naps and keeps unscored sleep timing', () => {
    const mapped = mapSleep({
      id: 'nap-1',
      start: '2026-03-02T18:00:00.000Z',
      end: '2026-03-02T18:40:00.000Z',
      nap: true,
      score_state: 'PENDING_SCORE',
      score: null
    })
    assert.equal(mapped.nap, true)
    assert.equal(mapped.scoreState, 'PENDING_SCORE')
    assert.equal(mapped.durationHours, '0.0')
    assert.equal(mapped.end, '2026-03-02T18:40:00.000Z')
  })

  it('adds recovery id from the related sleep', () => {
    const mapped = mapRecovery(scoredRecovery)
    assert.deepEqual(Object.keys(mapped), recoveryKeys)
    assert.equal(mapped.date, scoredRecovery.created_at)
    assert.equal(mapped.score, 71)
    assert.equal(mapped.hrv, 64.2)
    assert.equal(mapped.rhr, 52)
    assert.equal(mapped.spo2, 96.4)
    assert.equal(mapped.id, scoredRecovery.sleep_id)
  })

  it('sorts sleeps, recoveries, and cycles newest first', () => {
    const olderSleep = { ...scoredSleep, id: 'old', start: '2026-03-01T04:10:00.000Z' }
    const newerSleep = { ...scoredSleep, id: 'new', start: '2026-03-03T04:10:00.000Z' }
    assert.deepEqual(mapSleeps([olderSleep, scoredSleep, newerSleep]).map(s => s.id), [
      'new', scoredSleep.id, 'old'
    ])

    const olderRecovery = { ...scoredRecovery, sleep_id: 'old', created_at: '2026-03-01T12:10:00.000Z' }
    const newerRecovery = { ...scoredRecovery, sleep_id: 'new', created_at: '2026-03-03T12:10:00.000Z' }
    assert.deepEqual(mapRecoveries([olderRecovery, scoredRecovery, newerRecovery]).map(r => r.id), [
      'new', scoredRecovery.sleep_id, 'old'
    ])

    const olderCycle = { ...scoredCycle, start: '2026-03-01T12:05:00.000Z', score: { ...scoredCycle.score, strain: 8 } }
    const newerCycle = { ...scoredCycle, start: '2026-03-03T12:05:00.000Z', score: { ...scoredCycle.score, strain: 15 } }
    const cycles = mapCycles([olderCycle, scoredCycle, newerCycle])
    assert.deepEqual(cycles.map(c => c.date), [
      '2026-03-03T12:05:00.000Z',
      '2026-03-02T12:05:00.000Z',
      '2026-03-01T12:05:00.000Z'
    ])
    assert.deepEqual(Object.keys(cycles[0]), cycleKeys)
  })
})

describe('dashboard history fetch', () => {
  const originalGet = whoopClient.whoopGet
  let calls

  beforeEach(() => {
    calls = []
  })

  afterEach(() => {
    whoopClient.whoopGet = originalGet
  })

  it('pages through WHOOP collections and returns the full since window', async () => {
    const sleeps = Array.from({ length: 30 }, (_, i) => ({
      ...scoredSleep,
      id: `sleep-${i}`,
      start: new Date(Date.parse('2026-03-30T04:10:00.000Z') - i * 86400000).toISOString(),
      end: new Date(Date.parse('2026-03-30T12:05:00.000Z') - i * 86400000).toISOString(),
      nap: i === 0
    }))
    const recoveries = Array.from({ length: 30 }, (_, i) => ({
      ...scoredRecovery,
      sleep_id: `sleep-${i}`,
      created_at: new Date(Date.parse('2026-03-30T12:10:00.000Z') - i * 86400000).toISOString()
    }))
    const cycles = Array.from({ length: 30 }, (_, i) => ({
      ...scoredCycle,
      id: 1000 + i,
      start: new Date(Date.parse('2026-03-30T12:05:00.000Z') - i * 86400000).toISOString()
    }))

    whoopClient.whoopGet = async (path, params = {}) => {
      calls.push({ path, params: { ...params } })
      if (path === '/v2/user/profile/basic') return { first_name: 'Ada', last_name: 'Lovelace' }
      if (path === '/v2/user/measurement/body') return { height_meter: 1.7, weight_kilogram: 70, max_heart_rate: 190 }

      const source = path === '/v2/activity/sleep' ? sleeps
        : path === '/v2/recovery' ? recoveries
          : path === '/v2/cycle' ? cycles
            : []
      const start = params.nextToken ? Number(params.nextToken) : 0
      const page = source.slice(start, start + 25)
      const next = start + 25 < source.length ? String(start + 25) : undefined
      return { records: page, next_token: next }
    }

    const res = mockRes()
    await getData({ query: { since: '2026-01-30T00:00:00Z' } }, res)

    assert.equal(res.statusCode, 200)
    assert.equal(res.body.sleeps.length, 30)
    assert.equal(res.body.recoveries.length, 30)
    assert.equal(res.body.cycles.length, 30)
    assert.equal(res.body.sleeps[0].id, 'sleep-0')
    assert.equal(res.body.sleeps[0].nap, true)
    assert.equal(res.body.sleeps[29].id, 'sleep-29')
    assert.equal(res.body.recoveries[0].id, 'sleep-0')
    assert.equal(res.body.latest.score, 71)
    assert.deepEqual(Object.keys(res.body.sleeps[1]), sleepKeys)
    assert.deepEqual(Object.keys(res.body.recoveries[0]), recoveryKeys)
    assert.deepEqual(Object.keys(res.body.cycles[0]), cycleKeys)

    const sleepStarts = calls.filter(c => c.path === '/v2/activity/sleep').map(c => c.params.start)
    const recoveryStarts = calls.filter(c => c.path === '/v2/recovery').map(c => c.params.start)
    const cycleStarts = calls.filter(c => c.path === '/v2/cycle').map(c => c.params.start)
    const workoutStarts = calls.filter(c => c.path === '/v2/activity/workout').map(c => c.params.start)
    assert.ok(sleepStarts.every(start => start === '2026-01-30T00:00:00.000Z'))
    assert.ok(recoveryStarts.every(start => start === '2026-01-30T00:00:00.000Z'))
    assert.ok(cycleStarts.every(start => start === '2026-01-30T00:00:00.000Z'))
    assert.ok(workoutStarts.every(start => start === '2026-01-30T00:00:00.000Z'))
    assert.equal(calls.filter(c => c.path === '/v2/activity/sleep').length, 2)
    assert.equal(calls.filter(c => c.path === '/v2/recovery').length, 2)
    assert.equal(calls.filter(c => c.path === '/v2/cycle').length, 2)
  })

  it('does not request months of history when since is omitted', async () => {
    whoopClient.whoopGet = async (path, params = {}) => {
      calls.push({ path, params: { ...params } })
      if (path === '/v2/user/profile/basic' || path === '/v2/user/measurement/body') return null
      return { records: [] }
    }

    const before = Date.now()
    const res = mockRes()
    await getData({ query: {} }, res)
    const after = Date.now()

    const sleepCall = calls.find(c => c.path === '/v2/activity/sleep')
    const workoutCall = calls.find(c => c.path === '/v2/activity/workout')
    const sleepStart = Date.parse(sleepCall.params.start)
    const workoutStart = Date.parse(workoutCall.params.start)
    assert.ok(sleepStart >= before - 36 * 60 * 60 * 1000 - 1000)
    assert.ok(sleepStart <= after - 36 * 60 * 60 * 1000 + 1000)
    assert.ok(workoutStart >= before - 24 * 60 * 60 * 1000 - 1000)
    assert.ok(workoutStart <= after - 24 * 60 * 60 * 1000 + 1000)
    assert.equal(calls.filter(c => c.params.nextToken).length, 0)
  })
})

describe('dashboard fetchAll', () => {
  const originalGet = whoopClient.whoopGet

  afterEach(() => {
    whoopClient.whoopGet = originalGet
  })

  it('follows next_token until WHOOP stops paging', async () => {
    const pages = [
      { records: [{ id: 1 }, { id: 2 }], next_token: 'page-2' },
      { records: [{ id: 3 }], next_token: null }
    ]
    const seen = []
    whoopClient.whoopGet = async (path, params) => {
      seen.push({ path, nextToken: params.nextToken || null, start: params.start, limit: params.limit })
      return pages.shift()
    }

    const records = await fetchAll('/v2/activity/sleep', { start: '2026-01-30T00:00:00.000Z' })
    assert.deepEqual(records.map(r => r.id), [1, 2, 3])
    assert.deepEqual(seen, [
      { path: '/v2/activity/sleep', nextToken: null, start: '2026-01-30T00:00:00.000Z', limit: 25 },
      { path: '/v2/activity/sleep', nextToken: 'page-2', start: '2026-01-30T00:00:00.000Z', limit: 25 }
    ])
  })
})
