import { randomUUID } from 'node:crypto'
import { buildAnnotationPrompt, resolveAnnotations } from '../play/annotation.js'

function parsePngBase64(value) {
  if (typeof value !== 'string' || !value) return null
  const clean = value.startsWith('data:image/png;base64,') ? value.slice('data:image/png;base64,'.length) : value
  return clean.startsWith('iVBORw0KGgo') && clean.length <= 12_000_000 ? clean : null
}

// No archive writes. Each show creates a separate document, including for the same frame.
export class PlayReviews {
  entries = new Map()

  request({ action, reviewId, capture, annotations, revision, annotatedImage, includeImage }) {
    if (action === 'show') {
      if (typeof capture?.data !== 'string' || !capture.data.startsWith('iVBORw0KGgo') || !capture.state ||
          ![capture.canvasWidth, capture.canvasHeight].every(size => Number.isInteger(size) && size > 0 && size <= 16384) ||
          !Array.isArray(capture.tree) || !Array.isArray(capture.scene?.nodes)) {
        throw new Error('Expected an inspected PNG frame and annotations')
      }
      const initial = resolveAnnotations(capture, annotations ?? [])
      reviewId = randomUUID()
      this.entries.set(reviewId, { capture, initial, revision: 0 })
      if (this.entries.size > 8) this.entries.delete(this.entries.keys().next().value)
      return { reviewId, captureId: capture.captureId, frame: capture.state.frame, count: initial.length, revision: 0 }
    }
    const entry = this.entries.get(reviewId)
    if (!entry) throw new Error('Unknown or expired reviewId')
    if (action === 'open') return { ...entry.capture, initial: entry.initial, revision: entry.revision }
    if (action === 'submit') {
      if (revision !== entry.revision) throw new Error('Review changed in another window. Copy your notes before reloading.')
      let nextImage = null
      if (annotatedImage !== undefined && annotatedImage !== null && annotatedImage !== '') {
        nextImage = parsePngBase64(annotatedImage)
        if (!nextImage) throw new Error('Expected a valid PNG annotatedImage (<= 12 MB base64)')
      }
      const nextInitial = resolveAnnotations(entry.capture, annotations ?? [])
      entry.initial = nextInitial
      if (nextImage) entry.annotatedImage = nextImage
      else delete entry.annotatedImage
      return { revision: ++entry.revision }
    }
    if (action !== 'get') throw new Error('Invalid review action')
    const items = entry.initial.map((item, i) => ({ ...item, id: `a${i + 1}` }))
    const imageBase64 = includeImage === true ? (entry.annotatedImage || entry.capture?.data) : null
    return {
      reviewId,
      captureId: entry.capture.captureId,
      revision: entry.revision,
      submitted: entry.revision > 0,
      ...buildAnnotationPrompt({ ...entry.capture, annotations: items }).json,
      ...(imageBase64 ? { data: Buffer.from(imageBase64, 'base64') } : {}),
    }
  }
}

export class PlayCaptures {
  frames = new Map()
  reviews = new Set()

  remember({ data, scene, tree, ...state }) {
    const captureId = randomUUID()
    this.frames.set(captureId, { captureId, data: data.toString('base64'), scene, tree, state, canvasWidth: state.width, canvasHeight: state.height })
    if (this.frames.size > 3) this.frames.delete(this.frames.keys().next().value)
    return captureId
  }

  async annotate({ action, captureId, annotations, reviewId, includeImage }, deliver) {
    if (action === 'get' && this.reviews.has(reviewId)) {
      return deliver({ action, reviewId, ...(includeImage === true ? { includeImage: true } : {}) })
    }
    if (action !== 'show') throw new Error('Unknown reviewId or action')
    const capture = this.frames.get(captureId)
    if (!capture) throw new Error('Unknown or expired captureId; take a screenshot with inspect:true')
    const result = await deliver({ action, capture, annotations })
    this.reviews.add(result.reviewId)
    if (this.reviews.size > 8) this.reviews.delete(this.reviews.values().next().value)
    return result
  }
}
