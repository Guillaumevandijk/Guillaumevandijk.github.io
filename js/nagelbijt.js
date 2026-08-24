import Chart from 'https://esm.sh/chart.js/auto'
import { supabase, getTable } from './supabase-client.js'

const TABLE = getTable('nagelbijt_streaks')
const YEAR_SECONDS = 365 * 24 * 60 * 60
/** Closer to 1 = more linear; lower = more like a log scale. */
const LOG_EXP = 0.08
const AXIS_MARKS = [
  { seconds: 60, label: '1 minuut' },
  { seconds: 3600, label: '1 uur' },
  { seconds: 3 * 3600, label: '3 uur' },
  { seconds: 86400, label: '1 dag' },
  { seconds: 7 * 86400, label: '1 week' },
  { seconds: 30 * 86400, label: '1 maand' },
  { seconds: YEAR_SECONDS, label: '1 jaar' },
]

let currentUserId = null
let running = null
let completed = []
let chart = null
let tickTimer = null
let visibilityBound = false

function elapsedSeconds(startedAt, endedAt = new Date()) {
  const start = new Date(startedAt).getTime()
  const end = endedAt instanceof Date ? endedAt.getTime() : new Date(endedAt).getTime()
  return Math.max(0, Math.floor((end - start) / 1000))
}

function formatDuration(totalSeconds) {
  const s = Math.max(0, Math.round(totalSeconds))
  const days = Math.floor(s / 86400)
  const hours = Math.floor((s % 86400) / 3600)
  const minutes = Math.floor((s % 3600) / 60)
  const seconds = s % 60
  const clock = `${String(hours).padStart(2, '0')}:${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}`
  if (days > 0) return `${days}d ${clock}`
  return clock
}

function toAxis(seconds) {
  return Math.pow(Math.max(1, Number(seconds) || 1), LOG_EXP)
}

function fromAxis(value) {
  return Math.pow(Math.max(0, Number(value) || 0), 1 / LOG_EXP)
}

function formatWhen(value) {
  return new Date(value).toLocaleString('nl-NL', {
    day: 'numeric',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit',
  })
}

function formatChartDate(value) {
  return new Date(value).toLocaleDateString('nl-NL', {
    day: 'numeric',
    month: 'short',
  })
}

function chartLabels(rows) {
  const dates = rows.map(item => formatChartDate(item.ended_at))
  const counts = new Map()
  for (const label of dates) counts.set(label, (counts.get(label) ?? 0) + 1)
  return rows.map((item, index) => (
    counts.get(dates[index]) > 1 ? formatWhen(item.ended_at) : dates[index]
  ))
}

function setRunningUi(on) {
  document.getElementById('nagelbijtStart').hidden = on
  document.getElementById('nagelbijtStop').hidden = !on
}

function renderTime() {
  const el = document.getElementById('nagelbijtTime')
  if (!el) return
  if (!running) {
    el.textContent = '—'
    return
  }
  el.textContent = formatDuration(elapsedSeconds(running.started_at))
}

function startTicking() {
  stopTicking()
  renderTime()
  tickTimer = setInterval(renderTime, 1000)
}

function stopTicking() {
  if (tickTimer) {
    clearInterval(tickTimer)
    tickTimer = null
  }
}

function renderTable() {
  const tbody = document.getElementById('nagelbijtTableBody')
  tbody.innerHTML = ''
  const rows = [...completed].sort(
    (a, b) => String(b.ended_at).localeCompare(String(a.ended_at))
  )
  if (rows.length === 0) {
    const tr = document.createElement('tr')
    const td = document.createElement('td')
    td.colSpan = 2
    td.className = 'settings-empty'
    td.textContent = 'Nog geen streaks.'
    tr.appendChild(td)
    tbody.appendChild(tr)
    return
  }
  for (const item of rows) {
    const tr = document.createElement('tr')
    const when = document.createElement('td')
    when.textContent = formatWhen(item.ended_at)
    const dur = document.createElement('td')
    dur.textContent = formatDuration(item.duration_seconds ?? elapsedSeconds(item.started_at, item.ended_at))
    tr.append(when, dur)
    tbody.appendChild(tr)
  }
}

function renderChart() {
  const canvas = document.getElementById('nagelbijtChart')
  if (!canvas) return
  const wrap = canvas.parentElement
  wrap.style.height = ''
  if (chart) {
    chart.destroy()
    chart = null
  }

  const rows = [...completed].sort(
    (a, b) => String(a.ended_at).localeCompare(String(b.ended_at))
  )
  if (rows.length === 0) {
    const ctx = canvas.getContext('2d')
    ctx.clearRect(0, 0, canvas.width, canvas.height)
    return
  }

  chart = new Chart(canvas, {
    type: 'bar',
    data: {
      labels: chartLabels(rows),
      datasets: [{
        label: 'Duur',
        data: rows.map(item => toAxis(
          item.duration_seconds ?? elapsedSeconds(item.started_at, item.ended_at)
        )),
        backgroundColor: '#2563eb',
      }],
    },
    options: {
      responsive: true,
      maintainAspectRatio: false,
      plugins: {
        legend: { display: false },
        tooltip: {
          callbacks: {
            title(items) {
              const row = rows[items[0]?.dataIndex]
              return row ? formatWhen(row.ended_at) : ''
            },
            label(ctx) {
              return formatDuration(fromAxis(ctx.raw))
            },
          },
        },
      },
      scales: {
        x: {
          title: { display: true, text: 'Datum' },
          ticks: {
            autoSkip: false,
            maxRotation: 45,
            minRotation: 0,
          },
        },
        y: {
          min: toAxis(1),
          max: toAxis(YEAR_SECONDS),
          title: { display: true, text: 'Duur' },
          afterBuildTicks(axis) {
            axis.ticks = AXIS_MARKS.map(mark => ({ value: toAxis(mark.seconds) }))
          },
          ticks: {
            autoSkip: false,
            callback(value) {
              const mark = AXIS_MARKS.find(item => Math.abs(toAxis(item.seconds) - value) < 1e-6)
              return mark?.label ?? ''
            },
          },
        },
      },
    },
  })
}

function splitRows(rows) {
  running = rows.find(item => !item.ended_at) ?? null
  completed = rows.filter(item => item.ended_at)
}

async function loadData() {
  const { data, error } = await supabase
    .from(TABLE)
    .select('*')
    .order('started_at', { ascending: true })

  if (error) {
    console.error(error)
    alert('Kon de timer niet laden. Draai de nagelbijt-SQL in Supabase als je dat nog niet gedaan hebt.')
    return
  }

  splitRows(data ?? [])
  setRunningUi(Boolean(running))
  if (running) startTicking()
  else {
    stopTicking()
    renderTime()
  }
  renderChart()
  renderTable()
}

async function onStart() {
  if (!currentUserId || running) return
  const { data, error } = await supabase
    .from(TABLE)
    .insert({ user_id: currentUserId, started_at: new Date().toISOString() })
    .select()
    .single()

  if (error) {
    console.error(error)
    alert('Kon de timer niet starten. Draai de nagelbijt-SQL in Supabase als je dat nog niet gedaan hebt.')
    return
  }

  running = data
  setRunningUi(true)
  startTicking()
}

async function onStop() {
  if (!running) return
  const endedAt = new Date()
  const duration = elapsedSeconds(running.started_at, endedAt)
  const { data, error } = await supabase
    .from(TABLE)
    .update({
      ended_at: endedAt.toISOString(),
      duration_seconds: duration,
    })
    .eq('id', running.id)
    .select()
    .single()

  if (error) {
    console.error(error)
    alert('Kon de timer niet stoppen.')
    return
  }

  completed.push(data)
  running = null
  stopTicking()
  setRunningUi(false)
  renderTime()
  renderChart()
  renderTable()
}

function bindUi(container) {
  if (container.dataset.nagelbijtMounted === '1') return
  container.dataset.nagelbijtMounted = '1'
  container.innerHTML = `
    <h2>Nagelbijt timer</h2>
    <p class="settings-hint">Zet de timer aan. Als je per ongeluk bijt, klik Stop. Dan zie je hoe lang je het volhield.</p>
    <p id="nagelbijtTime" class="nagelbijt-time">—</p>
    <div class="nagelbijt-actions">
      <button type="button" id="nagelbijtStart" class="nagelbijt-start">Start</button>
      <button type="button" id="nagelbijtStop" class="nagelbijt-stop" hidden>Stop</button>
    </div>
    <div class="chart-wrap chart-wrap--tall">
      <canvas id="nagelbijtChart" aria-label="Staafdiagram van streaks"></canvas>
    </div>
    <table>
      <thead>
        <tr>
          <th>Gestopt</th>
          <th>Duur</th>
        </tr>
      </thead>
      <tbody id="nagelbijtTableBody"></tbody>
    </table>
  `
  document.getElementById('nagelbijtStart').addEventListener('click', onStart)
  document.getElementById('nagelbijtStop').addEventListener('click', onStop)
  if (!visibilityBound) {
    visibilityBound = true
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'visible') renderTime()
    })
  }
}

export async function mountNagelbijt(container, userId) {
  if (!container) return
  currentUserId = userId
  bindUi(container)
  await loadData()
}
