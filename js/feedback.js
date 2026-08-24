import { supabase, getTable } from './supabase-client.js'
import { initAuth } from './auth.js'

const TABLE = getTable('feedback')
const SCALE = [1, 2, 3]

let rows = []

function formatWhen(value) {
  if (!value) return '—'
  return new Date(value).toLocaleString('nl-NL', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  })
}

function clampedScore(value) {
  const n = Number(value)
  if (!Number.isInteger(n) || n < 1) return null
  return Math.min(3, n)
}

function scoreButtons(current, ariaLabel, onPick) {
  const wrap = document.createElement('div')
  wrap.className = 'inbox-score'
  wrap.setAttribute('role', 'group')
  wrap.setAttribute('aria-label', ariaLabel)
  const selected = clampedScore(current)

  for (const n of SCALE) {
    const btn = document.createElement('button')
    btn.type = 'button'
    btn.className = `inbox-score-btn inbox-score-btn--${n}`
    btn.textContent = String(n)
    btn.setAttribute('aria-pressed', String(selected === n))
    btn.addEventListener('click', () => onPick(selected === n ? null : n))
    wrap.appendChild(btn)
  }
  return wrap
}

function sortScore(value) {
  const n = Number(value)
  return Number.isInteger(n) && n >= 1 ? n : 99
}

function sortRows(list) {
  return [...list].sort((a, b) => {
    const pa = sortScore(a.priority)
    const pb = sortScore(b.priority)
    if (pa !== pb) return pa - pb
    const ea = sortScore(a.ease)
    const eb = sortScore(b.ease)
    if (ea !== eb) return ea - eb
    return String(b.created_at ?? '').localeCompare(String(a.created_at ?? ''))
  })
}

function renderInbox() {
  const root = document.getElementById('inboxList')
  root.innerHTML = ''
  const items = sortRows(rows)

  if (items.length === 0) {
    const empty = document.createElement('p')
    empty.className = 'settings-empty'
    empty.textContent = 'Nog geen feedback.'
    root.appendChild(empty)
    return
  }

  const wrap = document.createElement('div')
  wrap.className = 'inbox-table-wrap'
  const table = document.createElement('table')
  table.className = 'inbox-table'
  table.innerHTML = `
    <thead>
      <tr>
        <th>Feedback</th>
        <th>Prioriteit</th>
        <th>Difficulty</th>
      </tr>
    </thead>
  `
  const tbody = document.createElement('tbody')

  for (const item of items) {
    const tr = document.createElement('tr')

    const feedbackCell = document.createElement('td')
    const meta = document.createElement('p')
    meta.className = 'inbox-meta'
    const bits = [item.email, item.page, formatWhen(item.created_at)].filter(Boolean)
    meta.textContent = bits.join(' · ')
    const text = document.createElement('p')
    text.className = 'inbox-text'
    text.textContent = item.text
    const remove = document.createElement('button')
    remove.type = 'button'
    remove.className = 'settings-delete'
    remove.textContent = 'Verwijderen'
    remove.addEventListener('click', () => removeItem(item))
    feedbackCell.append(meta, text, remove)

    const priorityCell = document.createElement('td')
    priorityCell.appendChild(scoreButtons(item.priority, 'Prioriteit', value => {
      savePatch(item.id, { priority: value })
    }))

    const difficultyCell = document.createElement('td')
    difficultyCell.appendChild(scoreButtons(item.ease, 'Difficulty', value => {
      savePatch(item.id, { ease: value })
    }))

    tr.append(feedbackCell, priorityCell, difficultyCell)
    tbody.appendChild(tr)
  }

  table.appendChild(tbody)
  wrap.appendChild(table)
  root.appendChild(wrap)
}

async function savePatch(id, patch) {
  const { data, error } = await supabase
    .from(TABLE)
    .update(patch)
    .eq('id', id)
    .select()
    .single()

  if (error) {
    console.error(error)
    alert('Kon niet opslaan. Draai de inbox-SQL in Supabase als je dat nog niet gedaan hebt.')
    await loadInbox()
    return
  }

  const index = rows.findIndex(row => row.id === id)
  if (index >= 0) rows[index] = data
  else rows.push(data)
  renderInbox()
}

async function removeItem(item) {
  const { error } = await supabase
    .from(TABLE)
    .update({ hidden: true })
    .eq('id', item.id)

  if (error) {
    console.error(error)
    alert('Kon niet verbergen. Draai de inbox-SQL in Supabase als je dat nog niet gedaan hebt.')
    return
  }

  rows = rows.filter(row => row.id !== item.id)
  renderInbox()
}

async function loadInbox() {
  const { data, error } = await supabase
    .from(TABLE)
    .select('*')
    .or('hidden.is.null,hidden.eq.false')
    .order('created_at', { ascending: false })

  if (error) {
    console.error(error)
    alert('Kon feedback niet laden.')
    rows = []
    renderInbox()
    return
  }

  rows = data ?? []
  renderInbox()
}

initAuth({
  onAuthenticated: () => { loadInbox() },
})
