const { whoopGet } = require('../utils/whoopClient')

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
  return workouts
    .slice()
    .sort((a, b) => new Date(b.start) - new Date(a.start))
    .map(mapWorkout)
}

exports.getData = async (req, res) => {
  // todayStart from client (local midnight ISO); fallback to 24h ago
  const todayStart = req.query.since || new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString()
  // sleep/recovery look back 36h from now to reliably capture the prior night
  const sleepStart = new Date(Date.now() - 36 * 60 * 60 * 1000).toISOString()

  try {
    const [profile, body, recoveries, sleeps, workouts, cycles] = await Promise.all([
      whoopGet('/v2/user/profile/basic').catch(() => null),
      whoopGet('/v2/user/measurement/body').catch(() => null),
      fetchAll('/v2/recovery', { start: sleepStart }),
      fetchAll('/v2/activity/sleep', { start: sleepStart }),
      fetchAll('/v2/activity/workout', { start: todayStart }),
      fetchAll('/v2/cycle', { start: sleepStart })
    ])

    const latest = selectLatestRecovery(recoveries)

    res.set('Cache-Control', 'no-store')
    res.json({
      profile: profile ? { first_name: profile.first_name, last_name: profile.last_name } : null,
      body,
      latest: latest ? {
        date: latest.created_at,
        score: latest.score?.recovery_score,
        hrv: latest.score?.hrv_rmssd_milli,
        rhr: latest.score?.resting_heart_rate,
        spo2: latest.score?.spo2_percentage
      } : null,
      recoveries: recoveries.map(r => ({
        date: r.created_at,
        score: r.score?.recovery_score,
        hrv: r.score?.hrv_rmssd_milli,
        rhr: r.score?.resting_heart_rate,
        spo2: r.score?.spo2_percentage
      })),
      sleeps: sleeps.filter(s => !s.nap).map(s => {
        const ss = s.score?.stage_summary || {}
        return {
          date: s.start,
          durationHours: (((ss.total_in_bed_time_milli || 0) - (ss.total_awake_time_milli || 0)) / 3600000).toFixed(1),
          performance: s.score?.sleep_performance_percentage,
          efficiency: s.score?.sleep_efficiency_percentage,
          rem: ((ss.total_rem_sleep_time_milli || 0) / 3600000).toFixed(2),
          deepSleep: ((ss.total_slow_wave_sleep_time_milli || 0) / 3600000).toFixed(2),
          light: ((ss.total_light_sleep_time_milli || 0) / 3600000).toFixed(2),
          respiratoryRate: s.score?.respiratory_rate
        }
      }),
      workouts: mapWorkouts(workouts),
      cycles: cycles.map(c => ({
        date: c.start,
        strain: c.score?.strain,
        avgHr: c.score?.average_heart_rate,
        kj: c.score?.kilojoule
      }))
    })
  } catch (err) {
    res.status(500).json({ error: err.message })
  }
}

exports.mapWorkout = mapWorkout
exports.mapWorkouts = mapWorkouts
