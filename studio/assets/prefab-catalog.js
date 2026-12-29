// https://oss.070077.xyz/prefabs/data.json, checked 2026-12-27.
// schemaVersion 2 / dataVersion 7.3.0 / rendering.imageSource Prefab.
// 3,161 non-empty sprite/<id>.png entries; seven null images excluded.
export const PREFAB_SOURCE = 'https://oss.070077.xyz/prefabs/'
export const PREFAB_CACHE_VERSION = 'prefab-v1'
const RANGES = [
  [10003004, 10003004], [10005001, 10005142], [10006001, 10006002],
  [10007002, 10007002], [10008001, 10008001], [10009001, 10009011],
  [10010010, 10010010], [10010030, 10010030], [10011009, 10011009],
  [10012001, 10012001], [10013002, 10013002], [10014001, 10014001],
  [10014021, 10014021], [10015001, 10015001], [10016001, 10016001],
  [20001001, 20001074], [20001076, 20001121], [20001123, 20001156],
  [20001158, 20001302], [20001304, 20001568], [20001570, 20001999],
  [20002001, 20002755], [20002757, 20002999], [20003001, 20003871],
  [30001001, 30001016], [30002001, 30002017], [30003001, 30003011],
  [30004001, 30004001], [30005001, 30005023], [30006001, 30006032],
  [30007001, 30007014], [30008001, 30008017],
]

// TIDE73 V–VII: all of these accepted SetImage and both imageType writes.
// Three have nonempty third-party PNGs despite showing a question mark on PC.
const empty = new Set([10003001, 20001075, 20001122, 20001157, 20001303, 20001569, 20002756])
const placeholder = new Set([20001297, 20001566, 20001664])
export function prefabPlaceholder(id) {
  return empty.has(id) ? 'empty-image' : placeholder.has(id) ? 'device-placeholder' : null
}

function builtInIcon(id) {
  return Number.isSafeInteger(id) && RANGES.some(([min, max]) => id >= min && id <= max)
}

export function testedPrefabImage(id) {
  return builtInIcon(id) || empty.has(id)
}

const extraIcons = new Map()
export function installPrefabRows(rows) {
  for (const row of rows) extraIcons.set(row.id, row)
}

export function prefabImageSize(id) {
  if (extraIcons.has(id)) return extraIcons.get(id).width
  if (!builtInIcon(id)) return null
  // The supplied PNGs are complete square icons, not trimmed atlas regions.
  return id === 10003004 || id === 10008001 ? 128 : 256
}

export function prefabDimensions(id) {
  const size = prefabImageSize(id)
  return extraIcons.get(id) ?? (size && { width: size, height: size })
}
