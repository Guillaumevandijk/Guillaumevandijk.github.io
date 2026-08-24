import { supabase, getTable } from './supabase-client.js'

export const PAGES = [
  { key: 'weight', href: 'sport.html', label: 'Gewicht' },
  { key: 'run', href: 'sport.html', label: 'Hardlopen' },
  { key: 'sport', href: 'sport.html', label: 'Beweging' },
  { key: 'voeding', href: 'voeding.html', label: 'Voeding' },
  { key: 'sleep', href: 'sleep.html', label: 'Slaap' },
  { key: 'ai', href: 'ai.html', label: 'AI' },
  { key: 'nagelbijt', href: 'index.html', label: 'Nagelbijt' },
]

export const ADMIN_PAGES = [
  { key: 'feedback', href: 'feedback.html', label: 'Inbox' },
]

export const LONG_GOAL_KEYS = ['long_goal_1', 'long_goal_2', 'long_goal_3']
export const SHORT_GOAL_KEYS = ['short_goal_1', 'short_goal_2', 'short_goal_3']

const DEFAULT_PAGES = PAGES.filter(page => page.key !== 'nagelbijt').map(page => page.key)
export const ALWAYS_VISIBLE = new Set(['home', 'settings'])
export const NESTED_PAGES = new Set(['run', 'weight', 'habits', 'nagelbijt'])
export const ADMIN_EMAIL = 'guillaumevandijk@gmail.com'

const ENABLED_PAGES_CACHE_KEY = 'enabled_pages'
const ADMIN_CACHE_KEY = 'is_admin'
const INBOX_PREF_KEY = 'inbox_pref_set'

export function isAdminEmail(email) {
  return String(email ?? '').toLowerCase() === ADMIN_EMAIL
}

export function getCachedIsAdmin() {
  return sessionStorage.getItem(ADMIN_CACHE_KEY) === '1'
}

function cacheIsAdmin(on) {
  sessionStorage.setItem(ADMIN_CACHE_KEY, on ? '1' : '0')
}

export function markInboxPrefSaved() {
  localStorage.setItem(INBOX_PREF_KEY, '1')
}

export function isInboxEnabled(enabledList, admin = getCachedIsAdmin()) {
  if (!admin) return false
  const enabled = enabledList ?? []
  if (enabled.includes('feedback')) return true
  return localStorage.getItem(INBOX_PREF_KEY) !== '1'
}

export function getCachedEnabledPages() {
  try {
    const raw = sessionStorage.getItem(ENABLED_PAGES_CACHE_KEY)
    if (!raw) return null
    const pages = JSON.parse(raw)
    return Array.isArray(pages) ? pages : null
  } catch {
    return null
  }
}

function cacheEnabledPages(pages) {
  sessionStorage.setItem(ENABLED_PAGES_CACHE_KEY, JSON.stringify(pages))
}

export function clearEnabledPagesCache() {
  sessionStorage.removeItem(ENABLED_PAGES_CACHE_KEY)
  sessionStorage.removeItem(ADMIN_CACHE_KEY)
}

function profilesTable() {
  return getTable('profiles')
}

export async function loadOrCreateProfile() {
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return null

  const { data, error } = await supabase
    .from(profilesTable())
    .select('*')
    .eq('id', user.id)
    .maybeSingle()

  if (error) {
    console.error(error)
    return null
  }

  if (data) return data

  const { data: created, error: insertError } = await supabase
    .from(profilesTable())
    .insert({
      id: user.id,
      display_name: user.email?.split('@')[0] ?? null,
      enabled_pages: DEFAULT_PAGES,
      home_page: 'home',
    })
    .select()
    .single()

  if (insertError) {
    console.error(insertError)
    return null
  }

  return created
}

export async function saveProfile(updates) {
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return { error: new Error('Niet ingelogd') }

  const { data, error } = await supabase
    .from(profilesTable())
    .update({ ...updates, updated_at: new Date().toISOString() })
    .eq('id', user.id)
    .select()
    .single()

  return { data, error }
}

export function isPageEnabled(key, enabledList) {
  const enabled = enabledList ?? []
  if (ALWAYS_VISIBLE.has(key)) return true
  if (key === 'sport') {
    return enabled.includes('sport') || enabled.includes('run') || enabled.includes('weight')
  }
  return enabled.includes(key)
}

export function applyNav(profile, email) {
  const enabledList = profile?.enabled_pages ?? getCachedEnabledPages() ?? DEFAULT_PAGES
  cacheEnabledPages(enabledList)

  const admin = email != null ? isAdminEmail(email) : getCachedIsAdmin()
  if (email != null) cacheIsAdmin(admin)

  document.querySelectorAll('.top-nav a[data-page]').forEach(link => {
    const key = link.dataset.page
    if (key === 'feedback') {
      link.hidden = !isInboxEnabled(enabledList, admin)
      return
    }
    if (ALWAYS_VISIBLE.has(key)) return
    link.hidden = !isPageEnabled(key, enabledList)
  })
}

export function redirectIfPageDisabled(profile, email) {
  const current = document.body.dataset.page
  if (!current || ALWAYS_VISIBLE.has(current)) return

  if (current === 'feedback') {
    const admin = email != null ? isAdminEmail(email) : getCachedIsAdmin()
    if (!isInboxEnabled(profile?.enabled_pages ?? DEFAULT_PAGES, admin)) {
      location.replace('index.html')
    }
    return
  }

  if (!profile) return

  const enabled = profile.enabled_pages ?? DEFAULT_PAGES
  if (isPageEnabled(current, enabled)) return

  location.replace('index.html')
}
