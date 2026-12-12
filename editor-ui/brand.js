// Keep the gradients local to the image, even with multiple editor instances in DSH.
const astrolabe = `<svg xmlns="http://www.w3.org/2000/svg" width="512" height="512" viewBox="0 0 128 128">
  <title>千星模拟器 · 星盘</title>
  <defs>
    <linearGradient id="glass" x1=".1" y1=".05" x2=".78" y2=".95">
      <stop stop-color="#6ff4ff"/><stop offset=".32" stop-color="#3299ff"/><stop offset=".72" stop-color="#2459d4"/><stop offset="1" stop-color="#103eb2"/>
    </linearGradient>
    <radialGradient id="sky" cx=".54" cy=".61" r=".63">
      <stop stop-color="#678cff"/><stop offset=".47" stop-color="#346eef"/><stop offset=".8" stop-color="#2056cd"/><stop offset="1" stop-color="#133caa"/>
    </radialGradient>
    <linearGradient id="wake" x1="0" y1="1" x2=".82" y2="0">
      <stop stop-color="#388bff"/><stop offset=".54" stop-color="#41deff"/><stop offset="1" stop-color="#eeffff"/>
    </linearGradient>
    <linearGradient id="gold" x1=".32" y1="0" x2=".69" y2="1">
      <stop stop-color="#fff6a3"/><stop offset=".4" stop-color="#ffe572"/><stop offset="1" stop-color="#ffae25"/>
    </linearGradient>
  </defs>
  <circle cx="64" cy="64" r="62" fill="url(#glass)"/>
  <circle cx="64" cy="64" r="54.5" fill="url(#sky)"/>
  <path fill="#72caff" opacity=".33" d="M13 50C17 25 42 5 72 10c14 2 26 9 35 21-13-9-28-10-41-5C46 34 41 50 23 55c-9 2-12 0-10-5Z"/>
  <path fill="url(#wake)" d="M10 48C-4 105 67 147 108 99L97 91C68 126 11 103 10 48Z"/>
  <path fill="url(#wake)" transform="rotate(180 64 64)" d="M10 48C-4 105 67 147 108 99L97 91C68 126 11 103 10 48Z"/>
  <path fill="#c2faff" d="M36 15C67-6 111 11 121 47 106 14 74 5 36 15Z M92 113C61 134 17 117 7 81c15 33 47 42 85 32Z"/>
  <path fill="#173fad" opacity=".48" d="m64 29 10 23 16-7-6 16 20 7-20 8 6 16-16-7-10 23-10-23-16 7 6-16-20-8 20-7-6-16 16 7Z"/>
  <path fill="#ffb331" d="m39 39 25 10 25-10-10 25 10 25-25-10-25 10 10-25Z"/>
  <path fill="#ffe986" d="m39 39 25 10 25-10-25 25Z M39 89l10-25 15 0Z M89 89 79 64H64Z"/>
  <path fill="url(#gold)" d="M64 23c8 26 14 32 41 41-27 8-33 14-41 41-8-27-14-33-41-41 27-9 33-15 41-41Z"/>
  <path fill="#fff7b7" d="M64 23v41H23c27-9 33-15 41-41Z"/>
  <path fill="#ffba25" d="M64 23c8 26 14 32 41 41L64 54Z M64 105C56 78 50 72 23 64l41 10Z"/>
  <path fill="#fffbd7" d="M64 45c3 13 6 16 19 19-13 3-16 6-19 19-3-13-6-16-19-19 13-3 16-6 19-19Z"/>
  <circle cx="29" cy="29" r="12" fill="#1d62d5"/><circle cx="99" cy="99" r="11" fill="#1a55c9"/>
  <path fill="#fff" d="M29 13c2.8 11.6 5 13 16 16-11 2.8-13.2 4.3-16 16-3-11.7-5-13.2-16-16 11-3 13-4.4 16-16Z"/>
  <path fill="#fff29c" d="M99 85c2 9.7 4.3 12 14 14-9.7 2.2-12 4.4-14 14-2.2-9.6-4.5-11.8-14-14 9.5-2 11.8-4.3 14-14Z"/>
  <circle cx="82" cy="28" r="3.4" fill="#ffdf63"/><circle cx="43" cy="99" r="3.3" fill="#e2ffff"/>
</svg>`

export const brandIcon = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(astrolabe)}`

// Standalone pages only. The embedded React editor does not own the host tab.
export function applyPageBrand(image) {
  if (image) image.src = brandIcon
  const link = document.createElement('link')
  link.rel = 'icon'
  link.href = brandIcon
  document.head.append(link)
}
