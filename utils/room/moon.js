const SYNODIC = 29.530588853
const KNOWN_NEW = Date.UTC(2000, 0, 6, 18, 14, 0)

function phaseName(age) {
  if (age < 1.85 || age >= 27.68) return 'New moon'
  if (age < 5.55) return 'Waxing crescent'
  if (age < 9.23) return 'First quarter'
  if (age < 12.91) return 'Waxing gibbous'
  if (age < 16.61) return 'Full moon'
  if (age < 20.3) return 'Waning gibbous'
  if (age < 23.99) return 'Last quarter'
  return 'Waning crescent'
}

function loadMoon(date = new Date()) {
  let age = ((date.getTime() - KNOWN_NEW) / 86400000) % SYNODIC
  if (age < 0) age += SYNODIC
  const illumination = Math.round((1 - Math.cos((2 * Math.PI * age) / SYNODIC)) / 2 * 100)
  return { phase: phaseName(age), illumination }
}

module.exports = { loadMoon }
