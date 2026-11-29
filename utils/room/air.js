const POLLEN = [
  ['alder_pollen', 'Alder'],
  ['birch_pollen', 'Birch'],
  ['grass_pollen', 'Grass'],
  ['mugwort_pollen', 'Mugwort'],
  ['olive_pollen', 'Olive'],
  ['ragweed_pollen', 'Ragweed']
]

function pollenLevel(value) {
  if (value < 20) return 'low'
  if (value < 80) return 'moderate'
  return 'high'
}

async function loadAir(home) {
  if (!home.coords) return null
  const { lat, lon } = home.coords
  const url = new URL('https://air-quality-api.open-meteo.com/v1/air-quality')
  url.searchParams.set('latitude', String(lat))
  url.searchParams.set('longitude', String(lon))
  url.searchParams.set('current', ['us_aqi', ...POLLEN.map(p => p[0])].join(','))
  url.searchParams.set('timezone', home.timezone)

  const res = await fetch(url, { signal: AbortSignal.timeout(8000) })
  if (!res.ok) throw new Error(`Air quality ${res.status}`)
  const current = (await res.json()).current || {}
  let pollen = null
  for (const [key, name] of POLLEN) {
    const value = current[key]
    if (value == null) continue
    if (!pollen || value > pollen.value) pollen = { name, value, level: pollenLevel(value) }
  }
  if (pollen && pollen.value <= 0) pollen = null
  return {
    aqi: current.us_aqi ?? null,
    pollen: pollen ? { name: pollen.name, level: pollen.level } : null
  }
}

module.exports = { loadAir }
