const RANK = { Extreme: 4, Severe: 3, Moderate: 2, Minor: 1 }

async function loadAlert(home) {
  if (!home.coords) return null
  const { lat, lon } = home.coords
  const url = `https://api.weather.gov/alerts/active?point=${lat},${lon}`
  const res = await fetch(url, {
    signal: AbortSignal.timeout(8000),
    headers: {
      Accept: 'application/geo+json',
      'User-Agent': 'RoomOS (https://whoop-gray.vercel.app)'
    }
  })
  if (res.status === 404) return null
  if (!res.ok) throw new Error(`Alerts ${res.status}`)
  const features = (await res.json()).features || []
  const ranked = features
    .map(f => f.properties || {})
    .filter(p => p.event)
    .sort((a, b) => (RANK[b.severity] || 0) - (RANK[a.severity] || 0))
  if (!ranked.length) return null
  const top = ranked[0]
  if ((RANK[top.severity] || 0) < RANK.Moderate) return null
  return { event: top.event, severity: top.severity || null }
}

module.exports = { loadAlert }
