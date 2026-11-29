function homeConfig() {
  const lat = Number(process.env.HOME_LAT)
  const lon = Number(process.env.HOME_LON)
  const timezone = process.env.HOME_TIMEZONE || 'America/New_York'
  return {
    timezone,
    wake: process.env.TARGET_WAKE || '07:30',
    coords: Number.isFinite(lat) && Number.isFinite(lon) ? { lat, lon } : null
  }
}

function zonedParts(date, timeZone) {
  const fmt = new Intl.DateTimeFormat('en-US', {
    timeZone,
    hourCycle: 'h23',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit'
  })
  const parts = {}
  for (const p of fmt.formatToParts(date)) {
    if (p.type !== 'literal') parts[p.type] = p.value
  }
  return parts
}

function zonedMidnightIso(timeZone, date = new Date()) {
  const parts = zonedParts(date, timeZone)
  const asUtc = Date.UTC(parts.year, parts.month - 1, parts.day, parts.hour, parts.minute, parts.second)
  const offset = asUtc - date.getTime()
  const midnightUtc = Date.UTC(parts.year, parts.month - 1, parts.day, 0, 0, 0)
  return new Date(midnightUtc - offset).toISOString()
}

function formatClock(date, timeZone) {
  const parts = zonedParts(date, timeZone)
  return `${parts.hour}:${parts.minute}`
}

module.exports = { homeConfig, zonedParts, zonedMidnightIso, formatClock }
