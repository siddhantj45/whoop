const bodyEl = document.querySelector('.col-body')
const storyEl = document.querySelector('.col-story')
const roomEl = document.querySelector('.col-room')
const buttons = document.querySelectorAll('.mock-switch button')

let payload = null
let mode = 'morning'
let forced = false
let clockTimer = null

function esc(value) {
  return String(value ?? '').replace(/[&<>"']/g, ch => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
  }[ch]))
}

function hm(ms) {
  if (ms == null) return ''
  const total = Math.round(ms / 60000)
  const h = Math.floor(total / 60)
  const m = total % 60
  if (h && m) return `${h}h ${String(m).padStart(2, '0')}m`
  if (h) return `${h}h`
  return `${m}m`
}

function clock(iso, timeZone) {
  if (!iso) return ''
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone, hourCycle: 'h23', hour: '2-digit', minute: '2-digit'
  }).formatToParts(new Date(iso))
  const bag = Object.fromEntries(parts.map(p => [p.type, p.value]))
  return `${bag.hour}:${bag.minute}`
}

function hourMinNow(timeZone) {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone, hourCycle: 'h23', hour: '2-digit', minute: '2-digit'
  }).formatToParts(new Date())
  const bag = Object.fromEntries(parts.map(p => [p.type, p.value]))
  return { hour: Number(bag.hour), minute: Number(bag.minute), text: `${bag.hour}:${bag.minute}` }
}

function dateLine(timeZone) {
  return new Intl.DateTimeFormat('en-US', {
    timeZone, weekday: 'long', month: 'short', day: 'numeric'
  }).format(new Date())
}

function updatedLine(iso, timeZone) {
  if (!iso) return ''
  return `Updated ${clock(iso, timeZone)}`
}

function modeForNow(timeZone) {
  const { hour, minute } = hourMinNow(timeZone)
  const mins = hour * 60 + minute
  if (mins >= 20 * 60 || mins < 5 * 60 + 30) return 'night'
  if (mins < 11 * 60) return 'morning'
  return 'day'
}

function num(value, digits) {
  if (value == null || Number.isNaN(Number(value))) return null
  return digits == null ? String(Math.round(value)) : Number(value).toFixed(digits)
}

function scoreTone(score) {
  if (score == null) return ''
  if (score >= 67) return 'good'
  if (score >= 34) return 'warn'
  return 'low'
}

function weekday(iso, timeZone) {
  return new Intl.DateTimeFormat('en-US', { timeZone, weekday: 'narrow' }).format(new Date(iso))
}

function chart(caption, unit, values, labels, tone, min, max) {
  const nums = values.map(v => (v == null ? null : Number(v))).filter(v => v != null)
  if (nums.length < 2) return ''
  const lo = Math.min(min, ...nums)
  const hi = Math.max(max, ...nums)
  const span = hi - lo || 1
  const x0 = 48
  const x1 = 452
  const yTop = 14
  const yBot = 118
  const pts = []
  values.forEach((v, i) => {
    if (v == null) return
    const x = x0 + (i / (values.length - 1)) * (x1 - x0)
    const y = yBot - ((v - lo) / span) * (yBot - yTop)
    pts.push(`${x.toFixed(1)},${y.toFixed(1)}`)
  })
  const last = pts[pts.length - 1].split(',')
  const ticks = [hi, (hi + lo) / 2, lo].map(n => String(Math.round(n)))
  const xs = labels.map((_, i) => x0 + (i / (labels.length - 1)) * (x1 - x0))
  return `
    <figure class="chart">
      <figcaption>${esc(caption)}</figcaption>
      <svg viewBox="0 0 460 164" role="img" aria-label="${esc(caption)} this week. Today is ${esc(nums[nums.length - 1])} ${esc(unit)}.">
        <g class="grid">
          <line x1="48" y1="14" x2="452" y2="14" />
          <line x1="48" y1="66" x2="452" y2="66" />
          <line x1="48" y1="118" x2="452" y2="118" />
        </g>
        <g class="axis">
          <text x="0" y="14" dominant-baseline="middle">${ticks[0]}</text>
          <text x="0" y="66" dominant-baseline="middle">${ticks[1]}</text>
          <text x="0" y="118" dominant-baseline="middle">${ticks[2]}</text>
        </g>
        <polyline class="series ${tone}" points="${pts.join(' ')}" />
        <circle class="now ${tone}" cx="${last[0]}" cy="${last[1]}" r="4" />
        <g class="xlabels">
          ${labels.map((label, i) => `<text x="${xs[i].toFixed(1)}" y="150" text-anchor="middle">${esc(label)}</text>`).join('')}
        </g>
      </svg>
    </figure>`
}

function charts(whoop, timeZone) {
  const trends = whoop?.trends || []
  if (trends.length < 2) return ''
  const labels = trends.map(t => weekday(`${t.date}T12:00:00Z`, timeZone))
  return `<div class="charts">
    ${chart('Recovery', '', trends.map(t => t.recovery), labels, 'rec', 40, 100)}
    ${chart('HRV, ms', 'ms', trends.map(t => t.hrv), labels, 'hrv', 40, 80)}
  </div>`
}

function dial(score) {
  const tone = scoreTone(score)
  const shown = score == null ? '–' : Math.round(score)
  const offset = score == null ? 565.49 : (565.49 * (1 - score / 100)).toFixed(1)
  return `
    <div class="dial is-drawn" id="dial">
      <svg viewBox="0 0 200 200" aria-hidden="true">
        <circle class="dial-track" cx="100" cy="100" r="90" />
        <circle class="dial-value ${tone}" cx="100" cy="100" r="90" style="stroke-dashoffset:${offset}" />
      </svg>
      <div class="dial-read">
        <p class="dial-num ${tone}">${shown}</p>
        <p class="dial-name">Recovery</p>
      </div>
    </div>`
}

function vitals(recovery) {
  if (!recovery) return ''
  const cells = []
  if (recovery.hrv != null) cells.push(`<p><b>${Math.round(recovery.hrv)}</b> <span>HRV</span></p>`)
  if (recovery.rhr != null) cells.push(`<p><b>${Math.round(recovery.rhr)}</b> <span>Resting</span></p>`)
  if (recovery.spo2 != null) cells.push(`<p><b>${num(recovery.spo2, 1)}</b> <span>SpO₂</span></p>`)
  if (recovery.skinTemp != null) cells.push(`<p><b>${num(recovery.skinTemp, 1)}°</b> <span>Skin</span></p>`)
  if (!cells.length) return ''
  return `<div class="vitals">${cells.join('')}</div>`
}

function band(strain) {
  if (strain?.value == null) return ''
  const marker = Math.max(0, Math.min(100, (strain.value / 21) * 100))
  const range = strain.band
    ? `style="left:${(strain.band.low / 21) * 100}%;width:${((strain.band.high - strain.band.low) / 21) * 100}%"`
    : ''
  const caption = strain.band
    ? `<div class="band-caption"><span>Today</span><span>${strain.band.low} – ${strain.band.high}</span></div>`
    : ''
  return `
    <div class="strain-band">
      ${caption}
      <div class="track">
        ${range ? `<div class="track-range" ${range}></div>` : ''}
        <div class="track-now" style="left:${marker}%"></div>
      </div>
      <div class="band-ends"><span>0</span><span>21</span></div>
    </div>`
}

function workoutBlock(w, timeZone, withZones) {
  const meta = [
    w.end && w.start ? hm(new Date(w.end) - new Date(w.start)) : null,
    w.strain != null ? `strain ${num(w.strain, 1)}` : null,
    w.averageHeartRate != null ? `avg ${Math.round(w.averageHeartRate)}` : null
  ].filter(Boolean).join(', ')
  let zones = ''
  if (withZones && w.zonesMilli) {
    const used = w.zonesMilli.slice(1, 5)
    const total = used.reduce((a, b) => a + b, 0) || 1
    zones = `
      <div class="zones" aria-hidden="true">
        ${used.map((ms, i) => `<i class="z${i + 1}" style="width:${(ms / total) * 100}%"></i>`).join('')}
      </div>
      <p class="stage-key">
        ${used.map((ms, i) => `<span>Z${i + 1} <b>${hm(ms)}</b></span>`).join('')}
      </p>`
  }
  return `
    <div class="workout">
      <p class="workout-name">${esc(titleCase(w.sport))}</p>
      <p class="workout-meta">${esc(meta)}</p>
      ${zones}
    </div>`
}

function titleCase(sport) {
  return String(sport || 'Workout').replace(/[_-]/g, ' ').replace(/\b\w/g, c => c.toUpperCase())
}

function napLine(naps, timeZone) {
  if (!naps?.length) return ''
  const nap = naps[naps.length - 1]
  return `<p class="nap">Nap, ${esc(hm(nap.asleepMilli))} at ${esc(clock(nap.start, timeZone))}</p>`
}

function weekStrip(week) {
  if (!week || (week.recoveryAvg == null && week.sleepPerformanceAvg == null)) return ''
  return `
    <div class="week">
      ${week.recoveryAvg != null ? `<p><b>${week.recoveryAvg}</b> recovery</p>` : ''}
      ${week.sleepPerformanceAvg != null ? `<p><b>${week.sleepPerformanceAvg}%</b> sleep</p>` : ''}
      <p><b>${week.shortNights || 0}</b> short nights</p>
    </div>`
}

function sleepBlock(sleep, timeZone) {
  if (!sleep) return ''
  const asleep = hm(sleep.asleepMilli)
  const match = asleep.match(/(\d+)h(?: (\d+)m)?/)
  const hours = match
    ? `${match[1]}<span>h</span>${match[2] ? ` ${match[2]}<span>m</span>` : ''}`
    : esc(asleep)
  const need = sleep.needed?.totalMilli ? `${hm(sleep.needed.totalMilli)} needed` : ''
  const window = sleep.start && sleep.end
    ? `${clock(sleep.start, timeZone)} – ${clock(sleep.end, timeZone)}`
    : ''
  return `
    <div class="sleep">
      <p class="sleep-hours">${hours}</p>
      ${need ? `<p class="sleep-need">${esc(need)}</p>` : ''}
      ${window ? `<p class="sleep-window">${esc(window)}</p>` : ''}
      <p class="stage-key">
        <span>REM <b>${esc(hm(sleep.remMilli))}</b></span>
        <span>Deep <b>${esc(hm(sleep.deepMilli))}</b></span>
        <span>Light <b>${esc(hm(sleep.lightMilli))}</b></span>
      </p>
      ${sleep.awakeMilli ? `<p class="awake">${esc(hm(sleep.awakeMilli))} awake</p>` : ''}
    </div>`
}

function renderBody(data) {
  const whoop = data.whoop
  const tz = data.timezone
  if (!whoop) {
    const why = data.whoopError ? esc(data.whoopError) : 'WHOOP is not connected.'
    bodyEl.innerHTML = `<div class="hero"><p class="say">${why}</p><p class="bed-why"><a href="/whoop/connect">Connect WHOOP</a></p></div>`
    return
  }
  const strain = whoop.strain || {}
  const strainNum = strain.value == null ? '–' : num(strain.value, 1)
  const range = strain.band ? `${strain.band.low} – ${strain.band.high}` : ''
  const close = !strain.band
    ? `${strainNum} strain`
    : strain.value < strain.band.low
      ? `${strainNum} strain, room to train`
      : strain.value > strain.band.high
        ? `${strainNum} strain, above ${range}`
        : `${strainNum} strain, inside ${range}`
  bodyEl.innerHTML = `
    <div class="hero">
      <div class="show-morning">
        ${dial(whoop.recovery?.score)}
        ${vitals(whoop.recovery)}
      </div>
      <div class="show-day">
        <p class="strain-num">${esc(strainNum)}</p>
        <p class="strain-name">Strain</p>
        ${band(strain)}
        ${strain.sentence ? `<p class="say">${esc(strain.sentence)}</p>` : ''}
        ${(whoop.workouts || []).slice(0, 1).map(w => workoutBlock(w, tz, true)).join('')}
        ${napLine(whoop.naps, tz)}
      </div>
      <div class="show-night">
        <p class="bed-num">${esc(whoop.bedtime || '–')}</p>
        <p class="bed-name">In bed</p>
        <p class="bed-why">For a ${esc(String(data.wake || '07:30').replace(/^0/, ''))} wake</p>
        <p class="night-close">${esc(close)}</p>
        ${band(strain)}
        ${(whoop.workouts || []).map(w => workoutBlock(w, tz, false)).join('')}
        ${weekStrip(whoop.week)}
      </div>
      ${charts(whoop, tz)}
    </div>`
}

function renderStory(data) {
  const whoop = data.whoop
  if (!whoop) {
    storyEl.innerHTML = ''
    return
  }
  const lines = whoop.insight || []
  storyEl.innerHTML = `
    <div class="show-morning stack">
      ${lines.map(line => `<p class="say">${esc(line)}</p>`).join('')}
      ${sleepBlock(whoop.sleep, data.timezone)}
      ${weekStrip(whoop.week)}
    </div>
    <div class="show-night stack">
      ${(lines[1] || lines[0]) ? `<p class="say">${esc(lines[1] || lines[0])}</p>` : ''}
      ${sleepBlock(whoop.sleep, data.timezone)}
    </div>`
}

function weatherBlock(data) {
  const fx = data.forecast
  if (!fx || fx.temp == null) return ''
  const hours = (fx.hours || []).map(h => `<p>${esc(h.label)}<b>${h.temp}°</b></p>`).join('')
  const air = data.air
  const bits = []
  if (air?.aqi != null) bits.push(`Air ${Math.round(air.aqi)}`)
  if (fx.uv != null) bits.push(`UV ${fx.uv}`)
  if (air?.pollen) bits.push(`${air.pollen.name.toLowerCase()} ${air.pollen.level}`)
  const alert = data.alert?.event ? `<p class="air">${esc(data.alert.event)}</p>` : ''
  return `
    ${alert}
    <div class="wx"><span class="wx-temp">${fx.temp}°</span><span class="wx-word">${esc(fx.condition || '')}</span></div>
    ${hours ? `<div class="hours">${hours}</div>` : ''}
    ${bits.length ? `<p class="air">${esc(bits.join(', '))}</p>` : ''}`
}

function roomColumn(data, modeName) {
  const tz = data.timezone
  const now = hourMinNow(tz)
  const moon = modeName === 'night' && data.moon
    ? `<p class="moonline">${esc(data.moon.phase)}, ${data.moon.illumination}%</p>`
    : ''
  const sunset = modeName === 'night' && data.forecast?.sunset
    ? `<p class="air">Sunset ${esc(clock(data.forecast.sunset, tz))}</p>`
    : ''
  return `
    <div class="show-${modeName}">
      <p class="room-time">${now.text}</p>
      <p class="room-meta"><span>${esc(dateLine(tz))}</span><span class="updated">${esc(updatedLine(data.asOf, tz))}</span></p>
      ${weatherBlock(data)}
      ${sunset}
      ${moon}
    </div>`
}

function renderRoom(data) {
  roomEl.innerHTML = ['morning', 'day', 'night'].map(name => roomColumn(data, name)).join('')
}

function applyMode(next) {
  mode = next
  document.body.dataset.mode = next
  buttons.forEach(btn => {
    btn.setAttribute('aria-pressed', btn.dataset.set === next ? 'true' : 'false')
  })
}

function render(data) {
  payload = data
  renderBody(data)
  renderStory(data)
  renderRoom(data)
  if (!forced) applyMode(modeForNow(data.timezone))
  else applyMode(mode)
}

async function refresh() {
  const res = await fetch('/new/data', { cache: 'no-store', credentials: 'same-origin' })
  if (res.status === 401) {
    window.location.href = '/login'
    return
  }
  if (!res.ok) throw new Error(`Room data ${res.status}`)
  render(await res.json())
}

buttons.forEach(btn => btn.addEventListener('click', () => {
  forced = true
  applyMode(btn.dataset.set)
}))

document.addEventListener('keydown', (event) => {
  const keys = { '1': 'morning', '2': 'day', '3': 'night' }
  if (!keys[event.key]) return
  forced = true
  applyMode(keys[event.key])
})

const params = new URLSearchParams(location.search)
const asked = params.get('mode')
if (['morning', 'day', 'night'].includes(asked)) {
  forced = true
  mode = asked
}

refresh().catch(err => {
  bodyEl.innerHTML = `<div class="hero"><p class="say">${esc(err.message)}</p></div>`
})

const fsBtn = document.getElementById('fs-btn')

function fullscreenOn() {
  return Boolean(document.fullscreenElement || document.webkitFullscreenElement)
}

function updateFullscreenButton() {
  fsBtn.textContent = fullscreenOn() ? 'Exit' : 'Full screen'
}

fsBtn.addEventListener('click', () => {
  const root = document.documentElement
  const pending = !fullscreenOn()
    ? (root.requestFullscreen || root.webkitRequestFullscreen)?.call(root)
    : (document.exitFullscreen || document.webkitExitFullscreen)?.call(document)
  if (pending && typeof pending.catch === 'function') pending.catch(() => {})
})

document.addEventListener('fullscreenchange', updateFullscreenButton)
document.addEventListener('webkitfullscreenchange', updateFullscreenButton)

clockTimer = setInterval(() => {
  if (!payload) return
  const text = hourMinNow(payload.timezone).text
  document.querySelectorAll('.room-time').forEach(el => { el.textContent = text })
}, 1000)
