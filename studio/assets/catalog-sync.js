import { imageIssue, imageSourceName, installImageRows, isRemoteImage } from './catalog.js'
import { installPrefabRows } from './prefab-catalog.js'
import { audioDuration, installAudioRows } from './audio-catalog.js'
import { installVfxRows, uiVfxAsset } from './ui-vfx-catalog.js'

export const catalogKinds = ['images', 'prefabs', 'audio', 'uivfx']

export function knownAsset(kind, id) {
  if (kind === 'images') return isRemoteImage(id) || (id >= 100001 && id <= 100006)
  if (kind === 'prefabs') return isRemoteImage(id, 'Prefab')
  if (kind === 'audio') return audioDuration(id) !== null
  return !!(uiVfxAsset(id) || uiVfxAsset(id, 'fullscreen'))
}

// Only the host reads provider JSON. The worker and browser receive the same
// compact additions, with no URLs, cache paths or changes to the saved project.
export function installCatalogs({ images, prefabs, audio, uivfx }) {
  if (images) installImageRows(images)
  if (prefabs) installPrefabRows(prefabs)
  if (audio) installAudioRows(audio)
  if (uivfx) installVfxRows(uivfx)
}

// Inspect actual render requests, including Lua-generated IDs. On normal play
// frames this visits only the scene delta, not the whole control hierarchy.
export function catalogNeeds({ boxes, scene, paint, tree, controls, effects, audio }, live) {
  const needs = {}
  // Keep only unresolved controls for this player. Moving an image or keeping
  // an effect on screen is not a new request, even after a network cooldown.
  const sameView = live && audio && live.sessionId === audio.sessionId && live.playerIndex === audio.playerIndex
  const images = sameView && !scene?.reset ? live.images : new Map()
  for (const id of scene?.removed || []) images.delete(id)
  function add(kind, id) {
    if (!Number.isSafeInteger(id) || id <= 0 || knownAsset(kind, id)) return
    needs[kind] ??= new Set()
    needs[kind].add(id)
  }
  function visit(items) {
    for (const row of items || []) {
      if (row.visible === false || row.visibleInHierarchy === false || row.activeInHierarchy === false) continue
      if (row.kind === 'image') {
        if (live && scene) {
          if (row.primitive !== 'missing') { images.delete(row.id); continue }
          const key = `${row.imageSource}:${row.imageId}`
          if (images.get(row.id) === key) continue
          images.set(row.id, key)
        }
        const source = imageSourceName(row.imageSource)
        if (imageIssue(row.imageId, source) === 'unknown-image') {
          if (source === 'StaticReference' && row.imageId > 100006) add('images', row.imageId)
          if (source === 'Prefab') add('prefabs', row.imageId)
        }
      } else if (row.kind === 'animation' || row.kind === 'fullscreen') {
        add('uivfx', Number(row.animationId))
      }
      if (row.children) visit(row.children)
    }
  }
  visit(boxes ?? scene?.nodes ?? scene?.changed ?? (paint?.length ? paint : tree))
  // A targeted tool read can be the first observation of a Lua-created ID.
  // These rows are shallow and include visibility inherited from ancestors.
  if (controls?.length) visit(controls)
  let missingEffects
  for (const row of effects || []) {
    const id = Number(row.animationId)
    if (knownAsset('uivfx', id)) continue
    const key = `${id}:${row.generation}`
    missingEffects ??= new Map()
    missingEffects.set(row.id, key)
    if (!sameView || live.effects?.get(row.id) !== key) add('uivfx', id)
  }
  const sequence = sameView ? live.sequence : 0
  if (audio && audio.sequence !== sequence) {
    for (const row of audio.recent) if (row.instanceId > sequence && !row.duration && !row.stopped) add('audio', row.audioId)
  }
  if (live && audio) {
    live.sessionId = audio.sessionId
    live.playerIndex = audio.playerIndex
    live.sequence = audio.sequence
    live.images = images
    live.effects = missingEffects
  }
  for (const kind of Object.keys(needs)) needs[kind] = [...needs[kind]]
  return needs
}

// The snapshot may already have changed while the request was in flight.
// Reclassify only missing images and masks, leaving geometry and edits intact.
export function resolveImageBoxes(boxes) {
  const update = row => row.primitive === 'missing' && isRemoteImage(row.imageId, row.imageSource)
    ? { ...row, primitive: 'sprite' } : row
  return boxes.map(row => row.masks ? { ...update(row), masks: row.masks.map(update) } : update(row))
}
