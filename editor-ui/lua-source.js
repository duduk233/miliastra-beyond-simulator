import { t } from '../studio/i18n.js'

// 行高、内边距同时用于 textarea、行号槽和高亮层，三者必须同源才能逐行对齐。
const LINE_HEIGHT = 21
const PAD_Y = 12
const PAD_X = 14
const OVERSCAN = 24
const MONO = 'ui-monospace,SFMono-Regular,"SF Mono",Consolas,"Liberation Mono",monospace'

const KEYWORDS = new Set([
  'and', 'break', 'do', 'else', 'elseif', 'end', 'false', 'for', 'function', 'goto',
  'if', 'in', 'local', 'nil', 'not', 'or', 'repeat', 'return', 'then', 'true',
  'until', 'while',
])

function isDigit(ch) {
  return ch >= '0' && ch <= '9'
}

function isIdentStart(ch) {
  return (ch >= 'a' && ch <= 'z') || (ch >= 'A' && ch <= 'Z') || ch === '_' || ch >= '\u0080'
}

function isIdentEnd(ch) {
  return isIdentStart(ch) || isDigit(ch)
}

// 从 start 处的 '[' 解析长括号/长字符串的开界，返回结束位置；不是长括号返回 null。
function longBracket(source, start) {
  if (source[start] !== '[') return null
  let level = 0
  let index = start + 1
  while (source[index] === '=') {
    level += 1
    index += 1
  }
  if (source[index] !== '[') return null
  const close = `]${'='.repeat(level)}]`
  const found = source.indexOf(close, index + 1)
  return { end: found < 0 ? source.length : found + close.length }
}

function scanShortString(source, start) {
  const quote = source[start]
  let index = start + 1
  while (index < source.length) {
    const ch = source[index]
    if (ch === '\\') {
      index += 2
      continue
    }
    if (ch === quote) return index + 1
    if (ch === '\n') return index
    index += 1
  }
  return index
}

function scanNumber(source, start) {
  let index = start
  if (source[index] === '0' && (source[index + 1] === 'x' || source[index + 1] === 'X')) {
    index += 2
    while (index < source.length && /[0-9a-fA-F.]/.test(source[index])) index += 1
    if (source[index] === 'p' || source[index] === 'P') {
      index += 1
      if (source[index] === '+' || source[index] === '-') index += 1
      while (index < source.length && isDigit(source[index])) index += 1
    }
    return index
  }
  while (index < source.length && isDigit(source[index])) index += 1
  if (source[index] === '.') {
    index += 1
    while (index < source.length && isDigit(source[index])) index += 1
  }
  if (source[index] === 'e' || source[index] === 'E') {
    index += 1
    if (source[index] === '+' || source[index] === '-') index += 1
    while (index < source.length && isDigit(source[index])) index += 1
  }
  return index
}

// 逐行切分为 [文本 | { text, cls }] 的数组。cls 为 kw / str / com / num；
// 普通标识符和空白保持字符串，避免为每个字符创建额外元素。
function tokenizeLua(source) {
  const lines = [[]]
  let line = 0
  let index = 0

  function addToken(text, cls) {
    const bucket = lines[line]
    const last = bucket[bucket.length - 1]
    if (cls) {
      if (last && typeof last === 'object' && last.cls === cls) last.text += text
      else bucket.push({ text, cls })
    } else if (typeof last === 'string') {
      bucket[bucket.length - 1] = last + text
    } else {
      bucket.push(text)
    }
  }

  function emit(text, cls) {
    if (!text) return
    let from = 0
    for (;;) {
      const newline = text.indexOf('\n', from)
      const part = newline < 0 ? text.slice(from) : text.slice(from, newline)
      if (part) addToken(part, cls)
      if (newline < 0) return
      lines.push([])
      line += 1
      from = newline + 1
    }
  }

  while (index < source.length) {
    const ch = source[index]
    if (ch === '\n') {
      emit('\n')
      index += 1
      continue
    }
    if (ch === '-' && source[index + 1] === '-') {
      const bracket = longBracket(source, index + 2)
      if (bracket) {
        emit(source.slice(index, bracket.end), 'com')
        index = bracket.end
        continue
      }
      let end = source.indexOf('\n', index)
      if (end < 0) end = source.length
      emit(source.slice(index, end), 'com')
      index = end
      continue
    }
    if (ch === '"' || ch === "'") {
      const end = scanShortString(source, index)
      emit(source.slice(index, end), 'str')
      index = end
      continue
    }
    if (ch === '[') {
      const bracket = longBracket(source, index)
      if (bracket) {
        emit(source.slice(index, bracket.end), 'str')
        index = bracket.end
        continue
      }
    }
    if (isDigit(ch) || (ch === '.' && isDigit(source[index + 1]))) {
      const end = scanNumber(source, index)
      emit(source.slice(index, end), 'num')
      index = end
      continue
    }
    if (isIdentStart(ch)) {
      let end = index + 1
      while (end < source.length && isIdentEnd(source[end])) end += 1
      const word = source.slice(index, end)
      emit(word, KEYWORDS.has(word) ? 'kw' : undefined)
      index = end
      continue
    }
    emit(ch)
    index += 1
  }

  return lines
}

export function createLuaSource(React) {
  const e = React.createElement

  // 外层只负责版面；真正的编辑仍然由内部原生 textarea 完成。高亮层只读、
  // 不接收指针事件，并按行窗口渲染，避免大文件每次输入都重建所有行节点。
  function LuaSource({ value, onChange }) {
    const text = value == null ? '' : String(value)
    const lines = React.useMemo(() => tokenizeLua(text), [text])
    const rootRef = React.useRef(null)
    const inputRef = React.useRef(null)
    const [viewport, setViewport] = React.useState({ top: 0, left: 0 })
    const [height, setHeight] = React.useState(480)

    React.useLayoutEffect(() => {
      const node = rootRef.current
      if (!node) return
      const measure = () => {
        const next = node.clientHeight
        if (next > 0) setHeight(next)
      }
      measure()
      if (typeof ResizeObserver !== 'function') return
      const observer = new ResizeObserver(measure)
      observer.observe(node)
      return () => observer.disconnect()
    }, [])

    // 切换脚本或由外部改写 value 时，textarea 的滚动位置可能被浏览器收敛。
    // 在绘制前读回真实滚动量，避免高亮层停留在旧位置。
    React.useLayoutEffect(() => {
      const node = inputRef.current
      if (!node) return
      setViewport((current) => current.top === node.scrollTop && current.left === node.scrollLeft
        ? current
        : { top: node.scrollTop, left: node.scrollLeft })
    }, [text])

    const total = lines.length
    const first = Math.min(Math.max(0, Math.floor(viewport.top / LINE_HEIGHT)), Math.max(0, total - 1))
    const visible = Math.ceil(height / LINE_HEIGHT) + 1
    const start = Math.max(0, first - OVERSCAN)
    const end = Math.min(total, first + visible + OVERSCAN)
    const gutterWidth = Math.max(44, String(total).length * 8 + 24)

    const highlight = []
    const gutter = []
    for (let index = start; index < end; index += 1) {
      highlight.push(e('div', { key: index, className: 'qxsim-lua-line' },
        lines[index].map((token, tokenIndex) => typeof token === 'string'
          ? token
          : e('span', { key: tokenIndex, className: `qxsim-lua-${token.cls}` }, token.text))))
      gutter.push(e('div', { key: index, className: 'qxsim-lua-lineno' }, String(index + 1)))
    }

    const offsetY = PAD_Y + start * LINE_HEIGHT - viewport.top
    const offsetX = PAD_X - viewport.left

    return e('div', {
      ref: rootRef,
      className: 'qxsim-lua-source',
      'data-quick-start-target': 'source',
      style: {
        '--qx-lua-gutter': `${gutterWidth}px`,
        '--qx-lua-line-h': `${LINE_HEIGHT}px`,
        '--qx-lua-pad-y': `${PAD_Y}px`,
        '--qx-lua-pad-x': `${PAD_X}px`,
        fontSize: '13px',
        lineHeight: `${LINE_HEIGHT}px`,
      },
    },
    e('div', { className: 'qxsim-lua-gutter', 'aria-hidden': true },
      e('div', { className: 'qxsim-lua-gutter-inner', style: { transform: `translateY(${offsetY}px)` } }, gutter)),
    e('div', { className: 'qxsim-lua-highlight', 'aria-hidden': true },
      e('pre', { className: 'qxsim-lua-code', style: { transform: `translate(${offsetX}px, ${offsetY}px)` } }, highlight)),
    e('textarea', {
      ref: inputRef,
      className: 'qxsim-lua-input',
      'aria-label': t('Lua 源码'),
      value: text,
      wrap: 'off',
      spellCheck: false,
      autoComplete: 'off',
      autoCorrect: 'off',
      autoCapitalize: 'off',
      onChange: (event) => { if (onChange) onChange(event.target.value) },
      onScroll: (event) => {
        const node = event.currentTarget
        const top = node.scrollTop
        const left = node.scrollLeft
        setViewport((current) => current.top === top && current.left === left ? current : { top, left })
      },
    }))
  }

  return LuaSource
}

export const LUA_SOURCE_CSS = `
.qxsim-lua-source{position:relative;isolation:isolate;width:100%;height:100%;min-width:0;min-height:0;overflow:hidden;background:var(--input);color:var(--text);--qx-lua-kw:#9333b9;--qx-lua-str:#b84712;--qx-lua-com:#167772;--qx-lua-num:#2255bd;--qx-lua-selection:#4075e53d;--qx-lua-caret:var(--text)}
/* Keep the editable text and overlay monospaced even with a custom UI font. */
.qxsim .qxsim-lua-source,.qxsim .qxsim-lua-source *{font-family:${MONO} !important}
.qxsim[data-theme=dark] .qxsim-lua-source{--qx-lua-kw:#cfa2ff;--qx-lua-str:#94d99a;--qx-lua-com:#7d889b;--qx-lua-num:#e4b06b;--qx-lua-selection:#5f8fff42}
.qxsim-lua-source:focus-within .qxsim-lua-gutter{box-shadow:inset 2px 0 var(--blue)}
.qxsim .qxsim-lua-source .qxsim-lua-input,.qxsim .qxsim-lua-source .qxsim-lua-code{box-sizing:border-box;margin:0;padding:0;border:0;font-family:inherit;font-size:inherit;line-height:var(--qx-lua-line-h);letter-spacing:0;tab-size:2;-moz-tab-size:2;white-space:pre;word-wrap:normal;overflow-wrap:normal;font-variant-ligatures:none;font-feature-settings:"liga" 0,"calt" 0}
.qxsim-lua-gutter{position:absolute;left:0;top:0;bottom:0;z-index:2;width:var(--qx-lua-gutter);overflow:hidden;border-right:1px solid var(--lineSoft);background:var(--panel2);pointer-events:none}
.qxsim-lua-gutter-inner{position:absolute;left:0;top:0;right:0;will-change:transform}
.qxsim-lua-lineno{height:var(--qx-lua-line-h);padding-right:10px;color:var(--muted);font-size:11.5px;line-height:var(--qx-lua-line-h);text-align:right;user-select:none}
.qxsim-lua-highlight{position:absolute;left:var(--qx-lua-gutter);right:0;top:0;bottom:0;z-index:1;overflow:hidden;pointer-events:none}
.qxsim-lua-code{position:absolute;left:0;top:0;min-width:100%;color:var(--text);will-change:transform}
.qxsim-lua-line{height:var(--qx-lua-line-h);white-space:pre}
.qxsim-lua-kw{color:var(--qx-lua-kw)}
.qxsim-lua-str{color:var(--qx-lua-str)}
.qxsim-lua-com{color:var(--qx-lua-com)}
.qxsim-lua-num{color:var(--qx-lua-num)}
.qxsim .qxsim-lua-source .qxsim-lua-input{position:absolute;inset:0;z-index:3;display:block;width:100%;height:100%;min-height:0;max-height:none;margin:0;padding:var(--qx-lua-pad-y) var(--qx-lua-pad-x) var(--qx-lua-pad-y) calc(var(--qx-lua-gutter) + var(--qx-lua-pad-x));border:0;outline:0;background:transparent;color:transparent;caret-color:var(--qx-lua-caret);resize:none;overflow:auto;scrollbar-color:color-mix(in srgb,var(--muted) 55%,transparent) transparent;overscroll-behavior:contain}
.qxsim .qxsim-lua-source .qxsim-lua-input:focus{box-shadow:none;border:0;outline:0}
.qxsim .qxsim-lua-source .qxsim-lua-input::selection{background:var(--qx-lua-selection);color:transparent}
.qxsim .qxsim-lua-source .qxsim-lua-input::placeholder{color:var(--muted)}
@media(prefers-reduced-motion:reduce){.qxsim-lua-source textarea,.qxsim-lua-source pre{will-change:auto}}
`
