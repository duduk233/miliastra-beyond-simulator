import { t } from '../studio/i18n.js'
const rgbHex = value => `#${(Number(value) & 0xffffff).toString(16).padStart(6, '0').toUpperCase()}`
const alphaPercent = alpha => String(Math.round(alpha / 255 * 100))
const SLIDER_DEBOUNCE_MS = 150

export function createColorField(React) {
  const e = React.createElement
  return function ColorField({ field, commit, registerFlush }) {
    const rgb = rgbHex(field.value)
    const alpha = Number(field.value) >>> 24
    const percent = alphaPercent(alpha)
    const [rgbDraft, setRgbDraft] = React.useState(rgb)
    const [alphaDraft, setAlphaDraft] = React.useState(percent)
    const rgbTextDirty = React.useRef(false)
    const alphaDirty = React.useRef(false)
    const colorInputRef = React.useRef(null)
    const alphaRangeRef = React.useRef(null)
    const pendingRgb = React.useRef(null)
    const pendingAlpha = React.useRef(null)
    const rgbInFlight = React.useRef(0)
    const alphaInFlight = React.useRef(0)
    const lastFlushedRgb = React.useRef(null)
    const lastFlushedAlpha = React.useRef(null)
    const latest = React.useRef({ key: field.key, rawValue: field.value, rgb, alpha, commit, readonly: !!field.readonly })
    latest.current = { key: field.key, rawValue: field.value, rgb, alpha, commit, readonly: !!field.readonly }
    const [rgbError, setRgbError] = React.useState('')
    const [alphaError, setAlphaError] = React.useState('')
    React.useEffect(() => {
      if (!rgbTextDirty.current && !pendingRgb.current && rgbInFlight.current === 0) {
        setRgbDraft(rgb); setRgbError('')
      }
    }, [rgb])
    React.useEffect(() => {
      if (!alphaDirty.current && !pendingAlpha.current && alphaInFlight.current === 0) {
        setAlphaDraft(percent); setAlphaError('')
      }
    }, [percent])

    function sendRgb(hex) {
      if (pendingRgb.current) {
        clearTimeout(pendingRgb.current.timer)
        pendingRgb.current = null
      }
      const parsed = parseInt(hex, 16)
      const { key, rawValue, commit: save } = latest.current
      rgbInFlight.current += 1
      // Merge with the latest queued snapshot so editing RGB never restores an older alpha.
      Promise.resolve(save(key, current => ((Number(current ?? rawValue) & 0xff000000) | parsed) >>> 0))
        .finally(() => { rgbInFlight.current -= 1 })
    }
    function flushRgb() {
      if (pendingRgb.current) sendRgb(pendingRgb.current.hex)
    }
    function sendAlpha(nextAlpha) {
      if (pendingAlpha.current) {
        clearTimeout(pendingAlpha.current.timer)
        pendingAlpha.current = null
      }
      const { key, rawValue, commit: save } = latest.current
      alphaInFlight.current += 1
      Promise.resolve(save(key, current => ((nextAlpha << 24) | (Number(current ?? rawValue) & 0xffffff)) >>> 0))
        .finally(() => { alphaInFlight.current -= 1 })
    }
    function flushAlpha() {
      if (pendingAlpha.current) sendAlpha(pendingAlpha.current.nextAlpha)
    }

    React.useEffect(() => {
      const colorEl = colorInputRef.current
      const rangeEl = alphaRangeRef.current
      const onColorChange = event => {
        if (latest.current.readonly) return
        const hex = event.currentTarget.value.trim().replace(/^#/, '').toUpperCase()
        if (!/^[0-9A-F]{6}$/.test(hex)) return
        rgbTextDirty.current = false
        setRgbDraft(`#${hex}`); setRgbError('')
        if (pendingRgb.current || `#${hex}` !== latest.current.rgb) {
          sendRgb(hex)
          lastFlushedRgb.current = hex
          queueMicrotask(() => { if (lastFlushedRgb.current === hex) lastFlushedRgb.current = null })
        }
      }
      const onRangeChange = event => {
        if (latest.current.readonly) return
        const raw = Number(event.currentTarget.value)
        if (!Number.isFinite(raw)) return
        const clamped = Math.max(0, Math.min(100, Math.round(raw)))
        const nextAlpha = Math.round(clamped / 100 * 255)
        alphaDirty.current = false
        setAlphaDraft(alphaPercent(nextAlpha)); setAlphaError('')
        if (pendingAlpha.current || nextAlpha !== latest.current.alpha) {
          sendAlpha(nextAlpha)
          lastFlushedAlpha.current = nextAlpha
          queueMicrotask(() => { if (lastFlushedAlpha.current === nextAlpha) lastFlushedAlpha.current = null })
        }
      }
      colorEl?.addEventListener('change', onColorChange)
      rangeEl?.addEventListener('change', onRangeChange)
      const flushAll = () => { flushRgb(); flushAlpha() }
      const unregister = registerFlush?.({ flush: flushAll, isPending: () => Boolean(pendingRgb.current || pendingAlpha.current) })
      return () => {
        colorEl?.removeEventListener('change', onColorChange)
        rangeEl?.removeEventListener('change', onRangeChange)
        unregister?.()
        flushAll()
      }
    }, [registerFlush])

    function pickRgb(input) {
      if (field.readonly) return
      const hex = input.trim().replace(/^#/, '').toUpperCase()
      if (!/^[0-9A-F]{6}$/.test(hex)) return
      rgbTextDirty.current = false
      setRgbDraft(`#${hex}`); setRgbError('')
      if (lastFlushedRgb.current === hex) {
        lastFlushedRgb.current = null
        return
      }
      if (pendingRgb.current) clearTimeout(pendingRgb.current.timer)
      pendingRgb.current = { hex, timer: setTimeout(flushRgb, SLIDER_DEBOUNCE_MS) }
    }
    function submitRgb(input) {
      const hex = input.trim().replace(/^#/, '')
      if (!/^[0-9a-f]{6}$/i.test(hex)) { setRgbError(t('请输入六位颜色，例如 #FF8800')); return }
      const upper = hex.toUpperCase()
      const normalized = `#${upper}`
      rgbTextDirty.current = false
      setRgbDraft(normalized); setRgbError('')
      if (pendingRgb.current || normalized !== rgb) sendRgb(upper)
    }
    function slideAlpha(input) {
      if (field.readonly) return
      const raw = Number(input)
      if (!Number.isFinite(raw)) return
      const clamped = Math.max(0, Math.min(100, Math.round(raw)))
      const nextAlpha = Math.round(clamped / 100 * 255)
      alphaDirty.current = false
      setAlphaDraft(alphaPercent(nextAlpha)); setAlphaError('')
      if (lastFlushedAlpha.current === nextAlpha) {
        lastFlushedAlpha.current = null
        return
      }
      if (pendingAlpha.current) clearTimeout(pendingAlpha.current.timer)
      pendingAlpha.current = { nextAlpha, timer: setTimeout(flushAlpha, SLIDER_DEBOUNCE_MS) }
    }
    function submitAlpha(input) {
      const value = Number(input)
      if (!String(input).trim() || !Number.isInteger(value) || value < 0 || value > 100) {
        setAlphaError(t('透明度请输入 0–100 的整数')); return
      }
      const nextAlpha = Math.round(value / 100 * 255)
      alphaDirty.current = false
      setAlphaDraft(alphaPercent(nextAlpha)); setAlphaError('')
      sendAlpha(nextAlpha)
    }
    const alphaTitle = t('Alpha：0% 完全透明，100% 完全不透明')
    const sliderValue = alphaDraft.trim() && Number.isFinite(Number(alphaDraft)) ? Math.max(0, Math.min(100, Number(alphaDraft))) : Number(percent)
    return e('div', { className: 'qxsim-color-editor', role: 'group', 'aria-label': t`${t(field.label)}与透明度` },
      e('div', { className: 'qxsim-field' },
        e('span', { className: 'qxsim-field-label' }, t(field.label)),
        e('span', { className: 'qxsim-color-row' },
          e('span', { className: 'qxsim-color-swatch', title: t('打开取色器') },
            e('input', { ref: colorInputRef, type: 'color', value: /^#[0-9a-f]{6}$/i.test(rgbDraft) ? rgbDraft : rgb, disabled: !!field.readonly, 'aria-label': t`${t(field.label)}取色器`, onChange: event => pickRgb(event.target.value), onBlur: flushRgb })),
          e('input', {
            type: 'text', value: rgbDraft, spellCheck: false, disabled: !!field.readonly, placeholder: '#RRGGBB',
            'aria-label': `${t(field.label)} RGB`, 'aria-invalid': !!rgbError,
            onChange: event => { rgbTextDirty.current = true; setRgbDraft(event.target.value); setRgbError('') },
            onBlur: () => { if (rgbTextDirty.current || pendingRgb.current) submitRgb(rgbDraft) },
            onKeyDown: event => {
              if (event.key === 'Enter') event.currentTarget.blur()
              if (event.key === 'Escape') {
                if (pendingRgb.current) { clearTimeout(pendingRgb.current.timer); pendingRgb.current = null }
                rgbTextDirty.current = false; setRgbDraft(rgb); setRgbError('')
              }
            },
          })),
        rgbError ? e('small', { className: 'qxsim-color-error', role: 'alert' }, rgbError) : null),
      e('div', { className: 'qxsim-field' },
        e('span', { className: 'qxsim-field-label', title: alphaTitle }, t('透明度')),
        e('span', { className: 'qxsim-alpha-row' },
          e('input', { ref: alphaRangeRef, type: 'range', min: 0, max: 100, step: 1, value: sliderValue, disabled: !!field.readonly, title: alphaTitle, 'aria-label': t`${t(field.label)}透明度滑块`, onChange: event => slideAlpha(event.target.value), onBlur: flushAlpha }),
          e('span', { className: 'qxsim-alpha-value' },
            e('input', {
              type: 'number', min: 0, max: 100, step: 1, inputMode: 'numeric', value: alphaDraft, disabled: !!field.readonly, title: alphaTitle,
              'aria-label': t`${t(field.label)}透明度`, 'aria-invalid': !!alphaError,
              onChange: event => { alphaDirty.current = true; setAlphaDraft(event.target.value); setAlphaError('') },
              // A rounded display is not an edit: keep imported 8-bit alpha on focus/blur.
              onBlur: () => { if (alphaDirty.current) submitAlpha(alphaDraft) },
              onKeyDown: event => {
                if (event.key === 'Enter') event.currentTarget.blur()
                if (event.key === 'Escape') {
                  if (pendingAlpha.current) { clearTimeout(pendingAlpha.current.timer); pendingAlpha.current = null }
                  alphaDirty.current = false; setAlphaDraft(percent); setAlphaError('')
                }
              },
            }), e('span', { 'aria-hidden': true }, '%'))),
        alphaError ? e('small', { className: 'qxsim-color-error', role: 'alert' }, alphaError) : null))
  }
}
