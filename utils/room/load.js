const { homeConfig } = require('./home')
const { loadWhoop } = require('./whoop')
const { loadForecast } = require('./forecast')
const { loadAir } = require('./air')
const { loadAlert } = require('./alerts')
const { loadMoon } = require('./moon')

async function attempt(name, fn) {
  try {
    return await fn()
  } catch (err) {
    console.error(`room source ${name}:`, err.message)
    return { error: err.message }
  }
}

function idle(source) {
  return { connected: false, source }
}

async function loadRoom() {
  const home = homeConfig()
  const [whoop, forecast, air, alert] = await Promise.all([
    attempt('whoop', () => loadWhoop(home)),
    attempt('forecast', () => loadForecast(home)),
    attempt('air', () => loadAir(home)),
    attempt('alert', () => loadAlert(home))
  ])

  return {
    asOf: new Date().toISOString(),
    timezone: home.timezone,
    wake: home.wake,
    place: home.coords ? { lat: home.coords.lat, lon: home.coords.lon } : null,
    whoop: whoop && !whoop.error ? whoop : null,
    whoopError: whoop && whoop.error ? whoop.error : null,
    forecast: forecast && !forecast.error ? forecast : null,
    air: air && !air.error ? air : null,
    alert: alert && !alert.error ? alert : null,
    moon: loadMoon(),
    calendar: idle('google-calendar'),
    tasks: idle('google-tasks'),
    mail: idle('gmail'),
    indoor: idle('home-assistant'),
    nowPlaying: idle('spotify')
  }
}

module.exports = { loadRoom }
