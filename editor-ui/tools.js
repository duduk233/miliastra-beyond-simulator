// Workspace and script paths use both separators on Desktop.
export function splitPath(path) {
  const end = Math.max(path.lastIndexOf('/'), path.lastIndexOf('\\')) + 1
  return { directory: path.slice(0, end), file: path.slice(end) }
}

export function createTools(React) {
  const e = React.createElement
  function icon(paths, size = 16) {
    return e('svg', { width: size, height: size, viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor',
      strokeWidth: 1.8, strokeLinecap: 'round', strokeLinejoin: 'round', 'aria-hidden': true },
    paths.map(([tag, attrs], key) => e(tag, { ...attrs, key })))
  }
  function Dropdown({ trigger, children, name, label, target, compact = false }) {
    const [open, setOpen] = React.useState(false)
    const root = React.useRef(null)
    const button = React.useRef(null)
    React.useEffect(() => {
      if (!open) return
      const outside = event => { if (!root.current?.contains(event.target)) setOpen(false) }
      document.addEventListener('pointerdown', outside)
      document.addEventListener('focusin', outside)
      return () => {
        document.removeEventListener('pointerdown', outside)
        document.removeEventListener('focusin', outside)
      }
    }, [open])
    return e('div', { ref: root, className: 'qxsim-dropdown', onKeyDown: event => {
      if (event.key === 'Escape') { setOpen(false); button.current.focus() }
    } },
    e('button', { ref: button, className: compact ? 'qxsim-iconbtn' : 'qxsim-action', 'aria-label': label, title: label,
      'data-quick-start-target': target, 'aria-expanded': open, onClick: () => setOpen(!open) }, trigger),
    e('div', { hidden: !open, className: `qxsim-popover qxsim-${name}-menu`, 'data-quick-start-target': target && `${target}-menu`,
      onClick: event => { if (event.target.closest('button')) setOpen(false) } }, children))
  }
  return { icon, Dropdown }
}
