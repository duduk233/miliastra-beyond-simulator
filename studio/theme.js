import { t } from './i18n.js'

const preferenceKey = 'qxqy-ui-theme'
const hostKey = 'qxqy-host-theme'
const change = 'qxqy-theme-change'
const modes = ['auto', 'light', 'dark']
let fallback = 'auto'

function read(key, otherwise = '') {
  try { return localStorage.getItem(key) || otherwise } catch { return otherwise }
}

export function themePreference() {
  const mode = read(preferenceKey, fallback)
  return modes.includes(mode) ? mode : 'auto'
}

export function setThemePreference(mode) {
  if (!modes.includes(mode)) return
  fallback = mode
  try { localStorage.setItem(preferenceKey, mode) } catch { /* This tab still works without storage. */ }
  window.dispatchEvent(new Event(change))
}

function hostTheme() {
  for (const element of [document.documentElement, document.body]) {
    const theme = element?.dataset.theme
    if (theme === 'dark' || theme === 'light') return theme
    const hint = element?.className?.match?.(/\b(dark|light)\b/i)
    if (hint) return hint[1].toLowerCase()
  }
  const scheme = getComputedStyle(document.documentElement).colorScheme
  return ['dark', 'light'].includes(scheme) ? scheme : ''
}

// Only the editor observes the host. Play windows write their own body theme.
export function watchTheme(update, editor = false) {
  const media = window.matchMedia('(prefers-color-scheme: dark)')
  const refresh = () => {
    const host = editor ? hostTheme() : read(hostKey)
    if (editor && host !== read(hostKey)) {
      try { localStorage.setItem(hostKey, host) } catch { /* optional cross-window sync */ }
    }
    const mode = themePreference()
    update(mode === 'auto' ? host || (media.matches ? 'dark' : 'light') : mode, mode)
  }
  const storage = event => { if (!event.key || event.key === preferenceKey || (!editor && event.key === hostKey)) refresh() }
  const observer = editor && new MutationObserver(refresh)
  if (editor) for (const node of [document.documentElement, document.body]) {
    observer.observe(node, { attributes: true, attributeFilter: ['data-theme', 'class', 'style'] })
  }
  media.addEventListener('change', refresh)
  window.addEventListener('storage', storage)
  window.addEventListener(change, refresh)
  refresh()
  return () => {
    if (observer) observer.disconnect()
    media.removeEventListener('change', refresh)
    window.removeEventListener('storage', storage)
    window.removeEventListener(change, refresh)
  }
}

export function themeOptions() {
  return [['auto', t('主题：自动')], ['light', t('主题：浅色')], ['dark', t('主题：深色')]]
}

export function themeSelect() {
  const select = document.createElement('select')
  select.className = 'theme-select'
  select.setAttribute('aria-label', t('界面主题'))
  for (const [value, label] of themeOptions()) select.add(new Option(label, value))
  select.value = themePreference()
  select.onchange = () => setThemePreference(select.value)
  return select
}
