process.env.DATABASE_URL = process.env.DATABASE_URL || 'postgres://127.0.0.1:5432/whoop'

const { describe, it } = require('node:test')
const assert = require('node:assert/strict')
const { mapWorkout, mapWorkouts } = require('../controllers/dashboard')

// Documented getWorkoutCollection record:
// https://developer.whoop.com/api/#getworkoutcollection
const scoredWorkout = {
  id: 'ecfc6a15-4661-442f-a9a4-f160dd7afae8',
  v1_id: 1043,
  user_id: 9012,
  created_at: '2022-04-24T11:25:44.774Z',
  updated_at: '2022-04-24T14:25:44.774Z',
  start: '2022-04-24T02:25:44.774Z',
  end: '2022-04-24T10:25:44.774Z',
  timezone_offset: '-05:00',
  sport_name: 'running',
  score_state: 'SCORED',
  score: {
    strain: 8.2463,
    average_heart_rate: 123,
    max_heart_rate: 146,
    kilojoule: 1569.34033203125,
    percent_recorded: 100,
    distance_meter: 1772.77035916,
    altitude_gain_meter: 46.64384460449,
    altitude_change_meter: -0.781372010707855,
    zone_durations: {
      zone_zero_milli: 300000,
      zone_one_milli: 600000,
      zone_two_milli: 900000,
      zone_three_milli: 900000,
      zone_four_milli: 600000,
      zone_five_milli: 300000
    }
  },
  sport_id: 1
}

const workoutKeys = [
  'id', 'date', 'sport', 'strain', 'avgHr', 'maxHr', 'kj', 'distanceM',
  'end', 'durationMin', 'timezoneOffset', 'scoreState', 'zoneMinutes'
]

describe('dashboard workouts', () => {
  it('appends session timing without changing existing scored fields', () => {
    const mapped = mapWorkout(scoredWorkout)

    assert.deepEqual(Object.keys(mapped), workoutKeys)
    assert.equal(mapped.id, scoredWorkout.id)
    assert.equal(mapped.date, '2022-04-24T02:25:44.774Z')
    assert.equal(mapped.sport, 'running')
    assert.equal(mapped.strain, 8.2463)
    assert.equal(mapped.avgHr, 123)
    assert.equal(mapped.maxHr, 146)
    assert.equal(mapped.kj, 1569.34033203125)
    assert.equal(mapped.distanceM, 1772.77035916)
    assert.equal(mapped.end, '2022-04-24T10:25:44.774Z')
    assert.equal(mapped.durationMin, 480)
    assert.equal(typeof mapped.durationMin, 'number')
    assert.equal(mapped.timezoneOffset, '-05:00')
    assert.equal(mapped.scoreState, 'SCORED')
    assert.deepEqual(mapped.zoneMinutes, {
      zone0: 5,
      zone1: 10,
      zone2: 15,
      zone3: 15,
      zone4: 10,
      zone5: 5
    })

    const wire = JSON.parse(JSON.stringify(mapped))
    assert.deepEqual(Object.keys(wire), workoutKeys)
  })

  it('converts partial zone milliseconds and keeps a zero zone', () => {
    const mapped = mapWorkout({
      ...scoredWorkout,
      start: '2022-04-24T12:00:00.000Z',
      end: '2022-04-24T12:01:30.000Z',
      score: {
        ...scoredWorkout.score,
        zone_durations: {
          zone_zero_milli: 0,
          zone_one_milli: 90000,
          zone_two_milli: 0,
          zone_three_milli: 0,
          zone_four_milli: 0,
          zone_five_milli: 0
        }
      }
    })

    assert.equal(mapped.durationMin, 1.5)
    assert.equal(mapped.zoneMinutes.zone0, 0)
    assert.equal(mapped.zoneMinutes.zone1, 1.5)
  })

  it('returns null zone minutes when the workout is not scored', () => {
    for (const scoreState of ['PENDING_SCORE', 'UNSCORABLE']) {
      const mapped = mapWorkout({
        start: '2022-04-24T14:00:00.000Z',
        end: '2022-04-24T14:45:30.000Z',
        timezone_offset: 'Z',
        sport_name: 'cycling',
        score_state: scoreState,
        score: null
      })

      assert.equal(mapped.date, '2022-04-24T14:00:00.000Z')
      assert.equal(mapped.sport, 'cycling')
      assert.equal(mapped.strain, undefined)
      assert.equal(mapped.avgHr, undefined)
      assert.equal(mapped.maxHr, undefined)
      assert.equal(mapped.kj, undefined)
      assert.equal(mapped.distanceM, undefined)
      assert.equal(mapped.end, '2022-04-24T14:45:30.000Z')
      assert.equal(mapped.durationMin, 45.5)
      assert.equal(mapped.timezoneOffset, 'Z')
      assert.equal(mapped.scoreState, scoreState)
      assert.equal(mapped.zoneMinutes, null)
    }
  })

  it('returns null zone minutes when a scored workout has no zone breakdown', () => {
    const { zone_durations, ...score } = scoredWorkout.score
    const mapped = mapWorkout({ ...scoredWorkout, score })
    assert.equal(mapped.scoreState, 'SCORED')
    assert.equal(mapped.zoneMinutes, null)
    assert.equal(mapped.strain, 8.2463)
  })

  it('returns null duration when start or end is missing', () => {
    assert.equal(mapWorkout({ ...scoredWorkout, end: null }).durationMin, null)
    assert.equal(mapWorkout({ ...scoredWorkout, start: undefined }).durationMin, null)
  })

  it('sorts workouts newest first without mutating the source list', () => {
    const older = {
      ...scoredWorkout,
      start: '2022-04-23T02:25:44.774Z',
      end: '2022-04-23T03:25:44.774Z',
      sport_name: 'walking'
    }
    const newer = {
      ...scoredWorkout,
      start: '2022-04-25T02:25:44.774Z',
      end: '2022-04-25T03:10:44.774Z',
      sport_name: 'cycling'
    }
    const records = [older, scoredWorkout, newer]
    const mapped = mapWorkouts(records)

    assert.deepEqual(records.map(w => w.sport_name), ['walking', 'running', 'cycling'])
    assert.deepEqual(mapped.map(w => w.date), [
      '2022-04-25T02:25:44.774Z',
      '2022-04-24T02:25:44.774Z',
      '2022-04-23T02:25:44.774Z'
    ])
    assert.equal(mapped[0].sport, 'cycling')
    assert.equal(mapped[0].durationMin, 45)
    assert.deepEqual(Object.keys(mapped[0]), workoutKeys)
  })
})
