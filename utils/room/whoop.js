const { whoopGet } = require('../whoopClient')
const { zonedMidnightIso, zonedParts, formatClock } = require('./home')

async function fetchAll(endpoint, params = {}) {
  const records = []
  let nextToken = null
  do {
    const query = { limit: 25, ...params }
    if (nextToken) query.nextToken = nextToken
    const res = await whoopGet(endpoint, query)
    records.push(...(res.records || []))
    nextToken = res.next_token || null
  } while (nextToken)
  return records
}

function bandFor(score, scoreState) {
  if (scoreState !== 'SCORED' || score == null) return null
  if (score >= 67) return { low: 14, high: 18 }
  if (score >= 34) return { low: 10, high: 14 }
  return { low: 0, high: 10 }
}

function strainSentence(value, band) {
  if (!band || value == null) return 'Strain band arrives with recovery.'
  if (value < band.low) return 'Room to train.'
  if (value > band.high) return "Above today's band."
  return 'Inside the band.'
}

function hm(ms) {
  if (ms == null) return null
  const total = Math.round(ms / 60000)
  const h = Math.floor(total / 60)
  const m = total % 60
  if (h && m) return `${h}h ${String(m).padStart(2, '0')}m`
  if (h) return `${h}h`
  return `${m}m`
}

function mapRecovery(r) {
  if (!r) return null
  return {
    date: r.created_at,
    scoreState: r.score_state || null,
    calibrating: Boolean(r.score?.user_calibrating),
    score: r.score?.recovery_score ?? null,
    hrv: r.score?.hrv_rmssd_milli ?? null,
    rhr: r.score?.resting_heart_rate ?? null,
    spo2: r.score?.spo2_percentage ?? null,
    skinTemp: r.score?.skin_temp_celsius ?? null
  }
}

function asleepMilli(s) {
  const ss = s.score?.stage_summary || {}
  return Math.max(0, (ss.total_in_bed_time_milli || 0) - (ss.total_awake_time_milli || 0))
}

function mapSleep(s) {
  const ss = s.score?.stage_summary || {}
  const need = s.score?.sleep_needed || {}
  const debt = need.need_from_sleep_debt_milli || 0
  const strain = need.need_from_recent_strain_milli || 0
  const nap = need.need_from_recent_nap_milli || 0
  const baseline = need.baseline_milli || 0
  return {
    start: s.start,
    end: s.end,
    asleepMilli: asleepMilli(s),
    awakeMilli: ss.total_awake_time_milli || 0,
    performance: s.score?.sleep_performance_percentage ?? null,
    efficiency: s.score?.sleep_efficiency_percentage ?? null,
    consistency: s.score?.sleep_consistency_percentage ?? null,
    respiratoryRate: s.score?.respiratory_rate ?? null,
    disturbances: s.score?.disturbance_count ?? ss.disturbance_count ?? null,
    cycles: s.score?.sleep_cycle_count ?? null,
    remMilli: ss.total_rem_sleep_time_milli || 0,
    deepMilli: ss.total_slow_wave_sleep_time_milli || 0,
    lightMilli: ss.total_light_sleep_time_milli || 0,
    needed: {
      baselineMilli: baseline,
      debtMilli: debt,
      strainMilli: strain,
      napMilli: nap,
      totalMilli: baseline + debt + strain + nap
    }
  }
}

function zonesMilli(w) {
  const z = w.score?.zone_durations || w.score?.zone_duration || {}
  const keys = ['zone_zero_milli', 'zone_one_milli', 'zone_two_milli', 'zone_three_milli', 'zone_four_milli', 'zone_five_milli']
  const values = keys.map(k => z[k] || 0)
  return values.some(v => v > 0) ? values : null
}

function mapWorkout(w) {
  return {
    start: w.start,
    end: w.end,
    sport: w.sport_name || 'Workout',
    strain: w.score?.strain ?? null,
    averageHeartRate: w.score?.average_heart_rate ?? null,
    maxHeartRate: w.score?.max_heart_rate ?? null,
    kilojoule: w.score?.kilojoule ?? null,
    distanceMeter: w.score?.distance_meter ?? null,
    zonesMilli: zonesMilli(w)
  }
}

function localDateKey(iso, timeZone) {
  const p = zonedParts(new Date(iso), timeZone)
  return `${p.year}-${p.month}-${p.day}`
}

function nextWake(timeZone, wakeHHMM, from = new Date()) {
  const [hh, mm] = wakeHHMM.split(':').map(Number)
  const parts = zonedParts(from, timeZone)
  const asUtc = Date.UTC(parts.year, parts.month - 1, parts.day, parts.hour, parts.minute, parts.second)
  const offset = asUtc - from.getTime()
  let wake = new Date(Date.UTC(parts.year, parts.month - 1, parts.day, hh, mm, 0) - offset)
  if (wake.getTime() <= from.getTime()) wake = new Date(wake.getTime() + 24 * 60 * 60 * 1000)
  return wake
}

function bedtimeClock(sleep, timeZone, wakeHHMM) {
  const total = sleep?.needed?.totalMilli
  if (!total) return null
  const wake = nextWake(timeZone, wakeHHMM)
  return formatClock(new Date(wake.getTime() - total), timeZone)
}

function insightLines(recovery, sleep, bedtime) {
  if (!recovery || recovery.scoreState !== 'SCORED' || recovery.score == null) {
    return ['Recovery is still scoring.']
  }
  if (recovery.calibrating) return ['WHOOP is still calibrating this baseline.']
  const score = recovery.score
  const first = score >= 67
    ? 'High recovery. Good day to push.'
    : score >= 34
      ? "Moderate recovery. Stay inside today's strain band."
      : 'Low recovery. Treat today as a rest day.'
  const lines = [first]
  const debt = sleep?.needed?.debtMilli || 0
  if (debt >= 60 * 60 * 1000) {
    const debtLabel = hm(debt)
    lines.push(bedtime
      ? `Sleep debt is ${debtLabel}. In bed by ${bedtime}.`
      : `Sleep debt is ${debtLabel}.`)
  }
  return lines
}

async function loadWhoop(home) {
  const { timezone, wake } = home
  const todayStart = zonedMidnightIso(timezone)
  const historyStart = new Date(Date.now() - 8 * 24 * 60 * 60 * 1000).toISOString()

  const [recoveries, sleeps, workouts, cycles] = await Promise.all([
    fetchAll('/v2/recovery', { start: historyStart }),
    fetchAll('/v2/activity/sleep', { start: historyStart }),
    fetchAll('/v2/activity/workout', { start: todayStart }),
    fetchAll('/v2/cycle', { start: historyStart })
  ])

  const scored = recoveries
    .filter(r => r.score_state === 'SCORED' && r.score?.recovery_score != null)
    .sort((a, b) => new Date(a.created_at) - new Date(b.created_at))

  const recovery = mapRecovery(scored[scored.length - 1] || recoveries
    .slice()
    .sort((a, b) => new Date(b.created_at) - new Date(a.created_at))[0])

  const mains = sleeps
    .filter(s => !s.nap)
    .sort((a, b) => new Date(a.start) - new Date(b.start))
  const sleep = mains.length ? mapSleep(mains[mains.length - 1]) : null
  const naps = sleeps
    .filter(s => s.nap && new Date(s.start) >= new Date(todayStart))
    .map(s => ({
      start: s.start,
      end: s.end,
      asleepMilli: asleepMilli(s)
    }))

  const cycle = cycles
    .filter(c => c.score?.strain != null)
    .sort((a, b) => new Date(a.start) - new Date(b.start))
    .pop()
  const strainValue = cycle?.score?.strain ?? null
  const band = bandFor(recovery?.score, recovery?.scoreState)
  const bed = bedtimeClock(sleep, timezone, wake)

  const byDay = new Map()
  for (const r of scored) {
    byDay.set(localDateKey(r.created_at, timezone), mapRecovery(r))
  }
  const trends = [...byDay.entries()]
    .sort((a, b) => a[0] < b[0] ? -1 : 1)
    .slice(-7)
    .map(([date, rec]) => ({ date, recovery: rec.score, hrv: rec.hrv }))

  const nightRows = mains.slice(-7).map(mapSleep)
  const scoredNights = nightRows.filter(s => s.performance != null)
  const recoveryNums = trends.map(t => t.recovery).filter(n => n != null)
  const week = {
    recoveryAvg: recoveryNums.length
      ? Math.round(recoveryNums.reduce((a, b) => a + b, 0) / recoveryNums.length)
      : null,
    sleepPerformanceAvg: scoredNights.length
      ? Math.round(scoredNights.reduce((a, s) => a + s.performance, 0) / scoredNights.length)
      : null,
    shortNights: nightRows.filter(s => s.asleepMilli > 0 && s.asleepMilli < 6 * 60 * 60 * 1000).length
  }

  return {
    connected: true,
    recovery,
    sleep,
    naps,
    strain: {
      value: strainValue,
      band,
      sentence: strainSentence(strainValue, band)
    },
    workouts: workouts
      .sort((a, b) => new Date(a.start) - new Date(b.start))
      .map(mapWorkout),
    trends,
    week,
    bedtime: bed,
    insight: insightLines(recovery, sleep, bed)
  }
}

module.exports = { loadWhoop, hm }
