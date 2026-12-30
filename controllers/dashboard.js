const whoopClient = require('../utils/whoopClient')

const DAY_MS = 24 * 60 * 60 * 1000
const SLEEP_LOOKBACK_MS = 36 * 60 * 60 * 1000

async function fetchAll(endpoint, params = {}) {
  const records = []
  let nextToken = null
  do {
    const query = { limit: 25, ...params }
    if (nextToken) query.nextToken = nextToken
    const res = await whoopClient.whoopGet(endpoint, query)
    records.push(...(res.records || []))
    nextToken = res.next_token || null
  } while (nextToken)
  return records
}

function parseTime(value) {
  if (value == null || value === '') return null
  const ms = new Date(value).getTime()
  return Number.isFinite(ms) ? ms : null
}

// Workouts honor `since` directly. Sleep, recovery, and cycle keep a 36h
// floor so the dashboard's local-midnight `since` still includes last night.
// A historical `since` (older than that floor) is used as-is.
function collectionWindows(sinceParam, now = Date.now()) {
  const sinceMs = parseTime(sinceParam)
  const workoutStartMs = sinceMs == null ? now - DAY_MS : sinceMs
  const lookbackMs = now - SLEEP_LOOKBACK_MS
  const sleepStartMs = sinceMs == null ? lookbackMs : Math.min(sinceMs, lookbackMs)
  return {
    workoutStart: new Date(workoutStartMs).toISOString(),
    sleepStart: new Date(sleepStartMs).toISOString()
  }
}

function newestFirst(records, field) {
  return records
    .slice()
    .sort((a, b) => new Date(b[field]) - new Date(a[field]))
}

// WHOOP collection endpoints are newest-first (related sleep start, descending).
// Pending and unscorable rows have no score; the app shows the newest scored recovery.
function selectLatestRecovery(recoveries) {
  return recoveries
    .filter(r =>
      r.score_state !== 'PENDING_SCORE' &&
      r.score_state !== 'UNSCORABLE' &&
      r.score?.recovery_score != null
    )
    .sort((a, b) => new Date(b.created_at) - new Date(a.created_at))[0] || null
}

function durationMinutes(start, end) {
  if (start == null || end == null || start === '' || end === '') return null
  const ms = new Date(end) - new Date(start)
  if (!Number.isFinite(ms)) return null
  return ms / 60000
}

// Heart-rate zones are only present once WHOOP has scored the workout.
function zoneMinutes(score, scoreState) {
  const zones = score?.zone_durations
  if (scoreState !== 'SCORED' || !zones) return null
  return {
    zone0: (zones.zone_zero_milli || 0) / 60000,
    zone1: (zones.zone_one_milli || 0) / 60000,
    zone2: (zones.zone_two_milli || 0) / 60000,
    zone3: (zones.zone_three_milli || 0) / 60000,
    zone4: (zones.zone_four_milli || 0) / 60000,
    zone5: (zones.zone_five_milli || 0) / 60000
  }
}

function mapWorkout(w) {
  return {
    id: w.id,
    date: w.start,
    sport: w.sport_name,
    strain: w.score?.strain,
    avgHr: w.score?.average_heart_rate,
    maxHr: w.score?.max_heart_rate,
    kj: w.score?.kilojoule,
    distanceM: w.score?.distance_meter,
    end: w.end,
    durationMin: durationMinutes(w.start, w.end),
    timezoneOffset: w.timezone_offset,
    scoreState: w.score_state,
    zoneMinutes: zoneMinutes(w.score, w.score_state)
  }
}

// getWorkoutCollection is newest-first. Sort here so a later page cannot
// put an older session in workouts[0].
function mapWorkouts(workouts) {
  return newestFirst(workouts, 'start').map(mapWorkout)
}

function mapRecovery(r) {
  return {
    date: r.created_at,
    score: r.score?.recovery_score,
    hrv: r.score?.hrv_rmssd_milli,
    rhr: r.score?.resting_heart_rate,
    spo2: r.score?.spo2_percentage,
    id: r.sleep_id
  }
}

function mapRecoveries(recoveries) {
  return newestFirst(recoveries, 'created_at').map(mapRecovery)
}

function mapSleep(s) {
  const ss = s.score?.stage_summary || {}
  return {
    date: s.start,
    durationHours: (((ss.total_in_bed_time_milli || 0) - (ss.total_awake_time_milli || 0)) / 3600000).toFixed(1),
    performance: s.score?.sleep_performance_percentage,
    efficiency: s.score?.sleep_efficiency_percentage,
    rem: ((ss.total_rem_sleep_time_milli || 0) / 3600000).toFixed(2),
    deepSleep: ((ss.total_slow_wave_sleep_time_milli || 0) / 3600000).toFixed(2),
    light: ((ss.total_light_sleep_time_milli || 0) / 3600000).toFixed(2),
    respiratoryRate: s.score?.respiratory_rate,
    end: s.end,
    id: s.id,
    nap: Boolean(s.nap),
    scoreState: s.score_state
  }
}

function mapSleeps(sleeps) {
  return newestFirst(sleeps, 'start').map(mapSleep)
}

function mapCycle(c) {
  return {
    date: c.start,
    strain: c.score?.strain,
    avgHr: c.score?.average_heart_rate,
    kj: c.score?.kilojoule
  }
}

function mapCycles(cycles) {
  return newestFirst(cycles, 'start').map(mapCycle)
}

function mapLatest(latest) {
  if (!latest) return null
  return {
    date: latest.created_at,
    score: latest.score?.recovery_score,
    hrv: latest.score?.hrv_rmssd_milli,
    rhr: latest.score?.resting_heart_rate,
    spo2: latest.score?.spo2_percentage
  }
}

exports.getData = async (req, res) => {
  const { workoutStart, sleepStart } = collectionWindows(req.query.since)

  try {
    const [profile, body, recoveries, sleeps, workouts, cycles] = await Promise.all([
      whoopClient.whoopGet('/v2/user/profile/basic').catch(() => null),
      whoopClient.whoopGet('/v2/user/measurement/body').catch(() => null),
      fetchAll('/v2/recovery', { start: sleepStart }),
      fetchAll('/v2/activity/sleep', { start: sleepStart }),
      fetchAll('/v2/activity/workout', { start: workoutStart }),
      fetchAll('/v2/cycle', { start: sleepStart })
    ])

    const latest = selectLatestRecovery(recoveries)

    res.set('Cache-Control', 'no-store')
    res.json({
      profile: profile ? { first_name: profile.first_name, last_name: profile.last_name } : null,
      body,
      latest: mapLatest(latest),
      recoveries: mapRecoveries(recoveries),
      sleeps: mapSleeps(sleeps),
      workouts: mapWorkouts(workouts),
      cycles: mapCycles(cycles)
    })
  } catch (err) {
    res.status(500).json({ error: err.message })
  }
}

exports.fetchAll = fetchAll
exports.collectionWindows = collectionWindows
exports.mapWorkout = mapWorkout
exports.mapWorkouts = mapWorkouts
exports.mapRecovery = mapRecovery
exports.mapRecoveries = mapRecoveries
exports.mapSleep = mapSleep
exports.mapSleeps = mapSleeps
exports.mapCycle = mapCycle
exports.mapCycles = mapCycles
