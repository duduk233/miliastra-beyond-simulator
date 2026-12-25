import { createReadStream, statSync } from 'node:fs'

function etagMatches(headerValue, etag) {
  if (!headerValue || !etag) return false
  const raw = String(headerValue).trim()
  if (raw === '*') return true
  const stripWeak = value => value.replace(/^W\//i, '').trim()
  const target = stripWeak(etag)
  return raw.split(',').some(token => stripWeak(token) === target)
}

function parseByteRange(rangeHeader, totalSize) {
  if (totalSize <= 0 || typeof rangeHeader !== 'string' || !/^bytes=/i.test(rangeHeader)) return null
  const spec = rangeHeader.slice(6).trim()
  if (!spec || spec.includes(',')) return null
  const match = spec.match(/^(\d*)-(\d*)$/)
  if (!match) return null
  const [, startText, endText] = match
  if (startText === '' && endText === '') return null
  if (startText === '') {
    const suffix = Number(endText)
    if (!Number.isSafeInteger(suffix) || suffix <= 0) return null
    return { start: Math.max(0, totalSize - suffix), end: totalSize - 1 }
  }
  const start = Number(startText)
  const end = endText === '' ? totalSize - 1 : Number(endText)
  if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end) || start < 0 || start >= totalSize || end < start) {
    return null
  }
  return { start, end: Math.min(end, totalSize - 1) }
}

function pipeFileSlice(filePath, response, start, end) {
  const stream = createReadStream(filePath, { start, end })
  const cleanup = () => {
    if (!stream.destroyed) stream.destroy()
  }
  response.once('close', cleanup)
  stream.on('error', () => {
    cleanup()
    if (!response.headersSent) {
      response.writeHead(500, { 'content-type': 'text/plain; charset=utf-8' })
    }
    if (!response.writableEnded) response.end()
  })
  stream.pipe(response)
}

export function serveByteRange(request, response, {
  data,
  filePath,
  size,
  contentType = 'video/webm',
  etag,
  filename,
  cacheControl = 'no-store',
  extraHeaders = {},
} = {}) {
  const method = request.method || 'GET'
  if (method !== 'GET' && method !== 'HEAD') {
    response.writeHead(405, {
      allow: 'GET, HEAD',
      'cache-control': 'no-store',
      'content-type': 'text/plain; charset=utf-8',
      ...extraHeaders,
    })
    response.end('GET or HEAD required')
    return
  }

  const totalSize = Number.isSafeInteger(size) && size >= 0
    ? size
    : data
      ? data.byteLength
      : statSync(filePath).size

  const baseHeaders = {
    'accept-ranges': 'bytes',
    'cache-control': cacheControl,
    'content-type': contentType,
    'x-content-type-options': 'nosniff',
    ...(etag ? { etag } : {}),
    ...(filename ? { 'content-disposition': `attachment; filename="${String(filename).replace(/[^a-zA-Z0-9._-]/g, '_')}"` } : {}),
    ...extraHeaders,
  }

  if (etag && etagMatches(request.headers['if-none-match'], etag)) {
    response.writeHead(304, {
      'accept-ranges': 'bytes',
      'cache-control': cacheControl,
      etag,
      ...extraHeaders,
    })
    response.end()
    return
  }

  let rangeHeader = request.headers.range
  const ifRange = request.headers['if-range']
  if (rangeHeader && ifRange !== undefined) {
    // RFC 9110 strong comparison for If-Range ETag; mismatch falls back to full 200.
    if (!etag || String(ifRange).trim() !== etag) rangeHeader = undefined
  }

  if (!rangeHeader) {
    response.writeHead(200, { ...baseHeaders, 'content-length': totalSize })
    if (method === 'HEAD' || totalSize === 0) {
      response.end()
      return
    }
    if (data) {
      const buf = Buffer.isBuffer(data) ? data : Buffer.from(data.buffer, data.byteOffset, data.byteLength)
      response.end(buf.subarray(0, totalSize))
      return
    }
    pipeFileSlice(filePath, response, 0, totalSize - 1)
    return
  }

  const range = parseByteRange(rangeHeader, totalSize)
  if (!range) {
    response.writeHead(416, {
      ...baseHeaders,
      'content-range': `bytes */${totalSize}`,
      'content-length': 0,
    })
    response.end()
    return
  }

  const { start, end } = range
  const chunkLength = end - start + 1
  response.writeHead(206, {
    ...baseHeaders,
    'content-range': `bytes ${start}-${end}/${totalSize}`,
    'content-length': chunkLength,
  })
  if (method === 'HEAD') {
    response.end()
    return
  }
  if (data) {
    const slice = data.subarray(start, end + 1)
    response.end(Buffer.isBuffer(slice) ? slice : Buffer.from(slice.buffer, slice.byteOffset, slice.byteLength))
    return
  }
  pipeFileSlice(filePath, response, start, end)
}
