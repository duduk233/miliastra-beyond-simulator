import { PREFAB_CACHE_VERSION, prefabImageSize, prefabPlaceholder, testedPrefabImage } from './prefab-catalog.js'

// Pinned from https://oss.070077.xyz/images/data.json (7.3 r2, 2026-12-27).
// 1,730 non-empty entries; all paths verified as sprite/<id>.png and
// border/<id>.json. Empty/missing entries are deliberately not admitted.
const extraImages = new Set()
export function installImageRows(rows) {
  for (const { id } of rows) extraImages.add(id)
}
export const IMAGE_SOURCE = 'https://oss.070077.xyz/images/'
export const IMAGE_CACHE_VERSION = 'sprite-v1'
export const IMAGE_ASSET_PREFIX = '/qxqy-assets/'
// The 7.3 r2 repair set changed 40 canvas sizes and one border at the same
// size (107201). Keep all other offline files and HTTP keys valid.
// Values are width, height, left, bottom, right, top (after trim restoration).
const revisedSprites = new Map([
  ...[100111,100113,100119,100129,102018,102022].map(id => [id, [32, 32, 0, 0, 0, 0]]),
  ...[100153,100154,100158,100167,100168,100169,100182,100189,100204,100213,101052,102026]
    .map(id => [id, [64, 64, 0, 0, 0, 0]]),
  ...[103017,103029,103030,103032].map(id => [id, [128, 128, 0, 0, 0, 0]]),
  [105004, [180, 168, 0, 0, 0, 0]],
  [105125, [152, 100, 0, 0, 0, 0]],
  [105191, [144, 144, 0, 0, 0, 0]],
  [105206, [256, 256, 0, 0, 0, 0]],
  [106004, [12, 12, 6, 6, 6, 6]],
  [107010, [1712, 1016, 0, 0, 0, 0]],
  [107020, [256, 256, 1, 1, 1, 1]],
  [107201, [44, 56, 29, 19, 15, 37]],
  [107222, [168, 88, 84, 0, 84, 0]],
  [107246, [128, 112, 64, 56, 64, 56]],
  [107282, [40, 40, 12, 28, 28, 12]],
  [107334, [248, 132, 124, 0, 124, 0]],
  [107337, [156, 84, 78, 0, 78, 0]],
  ...[109013,109016,109017,109018].map(id => [id, [136, 136, 0, 0, 0, 0]]),
  ...[109072,109075].map(id => [id, [200, 180, 0, 0, 0, 0]]),
])
export function staticSpriteRevision(id) { return revisedSprites.has(id) ? '73' : '' }

export function checkStaticSprite(id, width, height, border) {
  const row = revisedSprites.get(id)
  if (!row) return
  if (width !== row[0] || height !== row[1] || (border && (border.left !== row[2] ||
      border.bottom !== row[3] || border.right !== row[4] || border.top !== row[5]))) {
    throw new Error(`Sprite ${id} does not match 7.3 catalog dimensions or borders`)
  }
}

const STATIC_RANGES = [
  [100001, 100006], [100101, 100214], [101001, 101080], [102001, 102052],
  [103001, 103148], [104001, 104010], [105001, 105317], [106001, 106096],
  [107001, 107020], [107031, 107402], [108001, 108020], [109001, 109075],
  [110001, 110053], [111001, 111266], [112001, 112090],
  [113001, 113002], [114001, 114009],
]

export function imageSourceName(source) {
  // Legacy/synthetic image specs omitted the source. Only that omission defaults
  // to StaticReference; unsupported explicit sources must not borrow its IDs.
  if (source == null || source === '') return 'StaticReference'
  return typeof source === 'string' ? source : (typeof source.Name === 'string' ? source.Name : 'Unknown')
}

export function imageAssetKey(id, source) { return `${imageSourceName(source)}:${id}` }

export function builtInStaticImage(id) {
  return Number.isSafeInteger(id) && STATIC_RANGES.some(([min, max]) => id >= min && id <= max)
}

// TIDE73 VI, shared-icons.json and preview-review.json. Only the first seven
// have an exact resource path and pixel match in the 7.3 Prefab survey.
const reviewed = new Map([
  [112006, { restored:'9e6fe7b5a819abdc59c3af5446282cb1156a603facc9fb8fcc2256bdc90e04ed',
    prefab:30001003, icon:'83c208dd53d58ceaffaf3649d277a21cecafc968b0c8bd31e66aa1471ddf283a' }],
  [112085, { restored:'d68ee40ff10c80887cc6441bae52372ef8ebe810da615342e3b70c58f8d6be81',
    prefab:30006031, icon:'0fbdf994e74202142066261e2d1b1b3c35f2bcfed8d84d4781ba492d1a8d0075' }],
  [112086, { restored:'6440cfbe7a4773f316f1781ef9510ff96972f61dd6da69bc6c9e692d18a98867',
    prefab:30006032, icon:'98690e2ff07dcb5e2020e168b4e6cddcee66e5152a4f6a02eaddb44be87b29e7' }],
  [112087, { restored:'7128d7ffd7f28fecb6046ff675e8f881aea3f9a99e5b6f092a7a06d0a4f7c7bf',
    prefab:30006030, icon:'9e6c8f67811685a51919390a21147244b5409c71b17b505b108759fcb9d5ca87' }],
  [112088, { restored:'cceb6549f4e4c673b179ba37f9db4e134ba49b8dd51ef3fb1dad132a7133172a',
    prefab:30008016, icon:'b494bcdff7183f65e57ed0c5ef68d8162e0b1c172dad122a1445617fd141442d' }],
  [112089, { restored:'b4b95f1fad915c0b001ee27ed4ec9e686fcc53f29a2a42a321f1adc6a40de2fb',
    prefab:30008017, icon:'dae9a3f9ece92b5b4a9dd55c9de564d5cdce6b7a1263e47710ba8f64e5c75007' }],
  [112090, { restored:'a798ef2e2463a80374044f70519eeb98365b561fca0be1022777669e6bc82584',
    prefab:30006029, icon:'ab5d38768fdbca7bd1c0a049605cf29d0e3e3ba15966addb352fb626757431db' }],
  // Warn only: a duplicate or a large difference at all three sample scales.
  [102003, { restored:'5eaccb4cfc176a01db50799972f93d0e072d80ab760036bdcd6a51514c116f65' }],
  [102004, { restored:'027a025f546711e5c693ccb48fa175e3a92468393040a8b6f64b728de561f8fe' }],
  [102005, { restored:'dcfab4e061bff38d61e542280e2f239b77970f7e45e4c22c65a8d349ca6c4fc6' }],
  [102006, { restored:'17c126db9da0e31b4c9d864eb4a863d57c9852b081e946b2115cd041bfb7c034' }],
  [102007, { restored:'821f7a106d1f502f4e78d9d7e984e259d1c5c5b4bc499e76fdaf2186ab4c5d94' }],
  [102039, { restored:'e4838f827c4aa0f82a740dcde1b5441ade985045cad61c3874f6e8c52a9905e8' }],
  [102040, { restored:'e8c7d89e0ef5b5c5fd021fbd56b2ae799104fb4396cf1aa4239093418a02998c' }],
  [103038, { restored:'851e61786125181b8a1731e96bc4fab4176a4f8fbca528db9e13385b129e494a' }],
  [107074, { restored:'e192842579b4508e4e16c16a6181e50d64a374c8fb463a7e00da9fb5a5401a63' }],
  [109029, { restored:'49f7eaef7c03a2c4629142bb9f3532ead691becb0da55a4f09fa3e463263c48d' }],
  [109034, { restored:'abc48f2f1a2db379e4cf0a6d612d644371a767133345116ffa02eb8136bd6908' }],
  [111074, { restored:'4c707b61139c226170bffbe453d356ff9b3030e2c74bd342a5086a40c63e0558' }],
])
export function reviewedStaticPreview(id, source) {
  return imageSourceName(source) === 'StaticReference' ? reviewed.get(id) : undefined
}

// Lua field eligibility is not the download list or the editor's slice control.
export function imageTypeAccess(id, source) {
  const name = imageSourceName(source)
  if (name === 'Prefab') return testedPrefabImage(id) ? 'rw' : null
  return name === 'StaticReference' && builtInStaticImage(id) ? 'rw' : null
}

export function isRemoteImage(id, source) {
  const name = imageSourceName(source)
  if (name === 'Prefab') return prefabImageSize(id) !== null
  return name === 'StaticReference' && id > 100006 && (builtInStaticImage(id) || extraImages.has(id))
}

export function imagePlaceholder(id, source) {
  return imageSourceName(source) === 'Prefab' ? prefabPlaceholder(id) : null
}

// Catalog facts only. A network or decoding error is reported by the loader.
export function imageIssue(id, source) {
  const name = imageSourceName(source)
  if (name !== 'StaticReference' && name !== 'Prefab') return 'unsupported-source'
  const placeholder = imagePlaceholder(id, name)
  if (placeholder) return placeholder
  const known = src => isRemoteImage(id, src) || imageTypeAccess(id, src)
  if (known(name)) return null
  return known(name === 'Prefab' ? 'StaticReference' : 'Prefab') ? 'source-mismatch' : 'unknown-image'
}

export function imageAssetUrl(id, revision = 0, source) {
  const name = imageSourceName(source)
  if (!['StaticReference', 'Prefab'].includes(name)) throw new Error(`Unsupported image source: ${name}`)
  const version = name === 'Prefab' ? PREFAB_CACHE_VERSION : IMAGE_CACHE_VERSION
  const catalog = name === 'StaticReference' && (staticSpriteRevision(id) || (reviewed.has(id) && '73i'))
  const query = [catalog && `catalog=${catalog}`, revision && `refresh=${encodeURIComponent(revision)}`].filter(Boolean).join('&')
  return `${IMAGE_ASSET_PREFIX}${version}/${id}.png${query ? `?${query}` : ''}`
}

export function imageMetadataUrl(id, revision = 0, source) {
  return imageAssetUrl(id, revision, source).replace('.png', '.json')
}
