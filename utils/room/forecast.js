const { zonedParts } = require('./home')

function weatherWord(code) {
  if (code == null) return null
  if (code === 0) return 'Clear'
  if (code <= 3) return 'Cloudy'
  if (code <= 48) return 'Fog'
  if (code <= 57) return 'Drizzle'
  if (code <= 67) return 'Rain'
  if (code <= 77) return 'Snow'
  if (code <= 82) return 'Showers'
  if (code <= 86) return 'Snow'
  return 'Storm'
}

function hourLabel(iso, timeZone) {
  const hour = Number(zonedParts(new Date(iso), timeZone).hour)
  const h = hour % 12 || 12
  return `${h}${hour < 12 ? 'a' : 'p'}`
}

async function loadForecast(home) {
  if (!home.coords) return null
  const { lat, lon } = home.coords
  const url = new URL('https://api.open-meteo.com/v1/forecast')
  url.searchParams.set('latitude', String(lat))
  url.searchParams.set('longitude', String(lon))
  url.searchParams.set('current', 'temperature_2m,weather_code')
  url.searchParams.set('hourly', 'temperature_2m,precipitation_probability,weather_code')
  url.searchParams.set('daily', 'temperature_2m_max,temperature_2m_min,uv_index_max,sunrise,sunset,precipitation_probability_max')
  url.searchParams.set('timezone', home.timezone)
  url.searchParams.set('forecast_days', '2')
  url.searchParams.set('temperature_unit', 'fahrenheit')

  const res = await fetch(url, { signal: AbortSignal.timeout(8000) })
  if (!res.ok) throw new Error(`Forecast ${res.status}`)
  const data = await res.json()
  const times = data.hourly?.time || []
  const now = Date.now()
  const upcoming = []
  for (let i = 0; i < times.length && upcoming.length < 6; i++) {
    if (new Date(times[i]).getTime() >= now - 30 * 60 * 1000) {
      upcoming.push({
        label: hourLabel(times[i], home.timezone),
        temp: Math.round(data.hourly.temperature_2m[i])
      })
    }
  }
  const today = data.daily || {}
  return {
    temp: Math.round(data.current?.temperature_2m),
    condition: weatherWord(data.current?.weather_code),
    high: today.temperature_2m_max?.[0] != null ? Math.round(today.temperature_2m_max[0]) : null,
    low: today.temperature_2m_min?.[0] != null ? Math.round(today.temperature_2m_min[0]) : null,
    precip: today.precipitation_probability_max?.[0] ?? null,
    uv: today.uv_index_max?.[0] != null ? Math.round(today.uv_index_max[0]) : null,
    sunrise: today.sunrise?.[0] || null,
    sunset: today.sunset?.[0] || null,
    hours: upcoming
  }
}

module.exports = { loadForecast }
