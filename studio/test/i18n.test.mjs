import test from 'node:test'
import assert from 'node:assert/strict'
import { resolveLocale, translate, loadSystemLanguage, getLocale, getSystemLanguage, setLanguagePreference } from '../i18n.js'
import { languageTypeFromClientLog } from '../host/client-language.js'
import { createSystemLanguageReader, localLanguageRequest, normalizeSystemLanguage } from '../host/system-language.js'
import en from '../locales/en.js'

test('Chinese language families use Chinese; other system languages default to English; manual choice wins', () => {
  for (const language of ['zh-CN', 'zh-TW', 'zh-Hant-HK', 'zh_SG', 'cmn-Hans', 'yue-HK']) {
    assert.equal(resolveLocale('auto', language), 'zh', language)
    assert.equal(resolveLocale('en', language), 'en')
  }
  for (const language of ['en-US', 'ja-JP', 'de-DE', 'ko-KR', 'fr', '']) {
    assert.equal(resolveLocale('auto', language), 'en', language)
    assert.equal(resolveLocale('zh', language), 'zh')
  }
  assert.equal(resolveLocale('auto', 'en-US', 'zh-CN'), 'zh')
  assert.equal(resolveLocale('auto', 'zh-CN', 'en-US'), 'en')
  assert.equal(resolveLocale('en', 'en-US', 'zh-CN'), 'en')
  assert.equal(resolveLocale('zh', 'en-US', 'en-US'), 'zh')
})

test('an English embedded browser follows the host UI language while manual selection still wins', async t => {
  const previousWindow = Object.getOwnPropertyDescriptor(globalThis, 'window')
  const previousNavigator = Object.getOwnPropertyDescriptor(globalThis, 'navigator')
  Object.defineProperty(globalThis, 'window', { configurable: true, value: new EventTarget() })
  Object.defineProperty(globalThis, 'navigator', { configurable: true, value: { language: 'en-US', languages: ['en-US'] } })
  t.after(() => {
    if (previousWindow) Object.defineProperty(globalThis, 'window', previousWindow); else delete globalThis.window
    if (previousNavigator) Object.defineProperty(globalThis, 'navigator', previousNavigator); else delete globalThis.navigator
    setLanguagePreference('auto')
  })
  setLanguagePreference('auto')
  await loadSystemLanguage('/legacy', async () => ({ ok: false, status: 400 }))
  assert.equal(getLocale(), 'en', 'old hosts must keep the browser fallback')
  await loadSystemLanguage('/locale', async () => ({ ok: true, json: async () => ({ ok: true, value: { language: 'zh-CN', source: 'windows-ui' } }) }))
  assert.equal(getLocale(), 'zh')
  assert.deepEqual(getSystemLanguage(), { language: 'zh-CN', source: 'windows-ui' })
  setLanguagePreference('en')
  assert.equal(getLocale(), 'en')
  setLanguagePreference('auto')
  assert.equal(getLocale(), 'zh')
})

test('translation and parameter substitution preserve content, paths and API identifiers', () => {
  assert.equal(translate('en', '元件'), 'Prefab')
  assert.equal(translate('en', '存档：{0}', '文本框 {1} <script>'), 'Save: 文本框 {1} <script>')
  assert.equal(translate('en', '图片 42 加载失败'), 'Failed to load image 42')
  assert.equal(translate('zh', '当前字体：{0}', 'E:\\我的字体\\a.ttf'), '当前字体：E:\\我的字体\\a.ttf')
  assert.equal(translate('en', 'game.GetLanguageType'), 'game.GetLanguageType')
  assert.equal(translate('en', '任意玩家内容'), '任意玩家内容')
  const parts = ['索引范围：', '–', '']; parts.raw = [...parts]
  assert.equal(translate('en', parts, 12, 99), 'Index range: 12–99')
})

test('every translation retains the original parameter slots', () => {
  const slots = message => [...new Set(message.match(/\{\d+\}/g) || [])].sort()
  for (const [key, value] of Object.entries(en)) {
    assert.ok(value, key)
    assert.deepEqual(slots(value), slots(key), key)
  }
})

test('client log language maps to LanguageType and keeps the latest request', () => {
  assert.equal(languageTypeFromClientLog('Request to set language:en\nRequest to set language:zh-cn'), 'LanguageChs')
  assert.equal(languageTypeFromClientLog('Request to set language:ja-jp'), 'LanguageJpn')
  assert.equal(languageTypeFromClientLog('no language here'), null)
})

test('Windows reads UI culture once, without inheriting English shell locale or opening a window', async () => {
  let calls = 0
  const reader = createSystemLanguageReader({ platform: 'win32', env: { SystemRoot: 'C:\\Windows', LANG: 'en_US.UTF-8' },
    execFile: async (executable, args, options) => {
      calls++
      assert.equal(executable, 'C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe')
      assert.ok(args.includes('-NoProfile') && args.includes('-NonInteractive'))
      assert.ok(args.at(-1).includes('Get-UICulture'))
      assert.equal(options.windowsHide, true)
      return { stdout: '\uFEFFzh-CN\r\n' }
    } })
  assert.deepEqual(await reader(), { language: 'zh-CN', source: 'windows-ui' })
  await reader()
  assert.equal(calls, 1)
})

test('macOS preferences, Linux message locales, unavailable commands and C locales have explicit fallbacks', async () => {
  const mac = createSystemLanguageReader({ platform: 'darwin', execFile: async () => ({ stdout: '(\n "zh-Hant-TW",\n en-US\n)' }) })
  assert.deepEqual(await mac(), { language: 'zh-Hant-TW', source: 'macos-ui' })
  const linux = createSystemLanguageReader({ platform: 'linux', env: { LANGUAGE: 'fr_FR:zh_CN', LC_ALL: 'de_DE.UTF-8' } })
  assert.deepEqual(await linux(), { language: 'fr-FR', source: 'host-locale' })
  const empty = createSystemLanguageReader({ platform: 'linux', env: { LANG: 'C.UTF-8' } })
  assert.deepEqual(await empty(), { language: '', source: 'browser' })
  const failed = createSystemLanguageReader({ platform: 'win32', execFile: async () => { throw new Error('blocked') } })
  assert.deepEqual(await failed(), { language: '', source: 'browser' })
  for (const value of ['C', 'POSIX', '../zh-CN', '<script>', '', null]) assert.equal(normalizeSystemLanguage(value), '')
})

test('server language hints are limited to direct loopback viewers, including IPv6', () => {
  const request = { headers: { host: 'localhost:4173' }, socket: { remoteAddress: '127.0.0.1' } }
  assert.equal(localLanguageRequest(request), true)
  assert.equal(localLanguageRequest({ headers: { host: '[::1]:4173' }, socket: { remoteAddress: '::1' } }), true)
  for (const headers of [{ host: 'public.example' }, { 'x-forwarded-for': '127.0.0.1' }, { via: 'proxy' }, { origin: 'https://elsewhere.invalid' }]) {
    assert.equal(localLanguageRequest({ ...request, headers: { ...request.headers, ...headers } }), false)
  }
  assert.equal(localLanguageRequest({ ...request, socket: { remoteAddress: '192.0.2.1' } }), false)
})
