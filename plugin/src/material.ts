/**
 * Pure material-catalogue logic: file-map parsing, format/resolution options,
 * selection pruning, workspace path rules and the metadata document.
 *
 * Nothing here touches the DOM or the network so the rules stay testable.
 */

import { isJsonObject, parseAssetFile, type AssetFile, type JsonObject } from './api'

export const MODEL_FORMATS = new Set(['blend', 'gltf', 'mtlx', 'fbx', 'obj', 'usd', 'usdz', 'abc'])

const FORMAT_ORDER = ['jpg', 'jpeg', 'png', 'exr', 'tif', 'tiff', 'hdr', 'webp']

const MAP_ORDER = [
  'Diffuse',
  'diff',
  'diffuse',
  'BaseColor',
  'albedo',
  'nor_gl',
  'nor_dx',
  'normal',
  'arm',
  'AO',
  'Rough',
  'roughness',
  'Metal',
  'metalness',
  'spec',
  'specular',
  'Displacement',
  'disp',
  'height',
  'Mask',
  'Opacity',
  'Emission',
  'Translucency',
]

const MAP_LABELS: Record<string, string> = {
  Diffuse: 'Diffuse / base colour',
  diff: 'Diffuse / base colour',
  diffuse: 'Diffuse / base colour',
  BaseColor: 'Base colour',
  albedo: 'Albedo',
  nor_gl: 'Normal (OpenGL)',
  nor_dx: 'Normal (DirectX)',
  normal: 'Normal',
  arm: 'ARM (AO / roughness / metal)',
  AO: 'Ambient occlusion',
  Rough: 'Roughness',
  roughness: 'Roughness',
  Metal: 'Metalness',
  metalness: 'Metalness',
  spec: 'Specular',
  specular: 'Specular',
  Displacement: 'Displacement / height',
  disp: 'Displacement / height',
  height: 'Height',
  Mask: 'Mask',
  Opacity: 'Opacity',
  Emission: 'Emission',
  Translucency: 'Translucency',
}

const DESTINATION_MAX_LENGTH = 400
const SEGMENT_MAX_LENGTH = 255
const MAX_FOLDER_ATTEMPTS = 100

export interface TextureMap {
  key: string
  label: string
  /** resolution -> format -> file */
  variants: Record<string, Record<string, AssetFile>>
}

export interface SelectedMapFile {
  key: string
  label: string
  format: string
  resolution: string
  fileName: string
  url: string
  size: number
  md5?: string
}

export interface MetadataOptions {
  assetId: string
  info: JsonObject
  files: JsonObject
  format: string
  resolution: string
  folder: string
  maps: readonly SelectedMapFile[]
  savedAt: Date
  pluginVersion: string
}

export function titleCase(value: string): string {
  return value
    .replace(/[_-]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/\b[a-z]/g, (letter) => letter.toUpperCase())
}

export function mapLabel(key: string): string {
  return MAP_LABELS[key] ?? titleCase(key)
}

export function mapOrder(key: string): number {
  const index = MAP_ORDER.indexOf(key)
  return index === -1 ? MAP_ORDER.length : index
}

/**
 * Extract only texture-map entries. Model packages (`blend`, `gltf`, `mtlx`,
 * ...) and their `include` blocks live in the same top-level object, so a map is
 * admitted only when it contains at least one image-format file.
 */
export function textureMaps(files: unknown): TextureMap[] {
  if (!isJsonObject(files)) return []

  const maps: TextureMap[] = []
  for (const [key, rawVariants] of Object.entries(files)) {
    if (MODEL_FORMATS.has(key.toLowerCase()) || !isJsonObject(rawVariants)) continue

    const variants: Record<string, Record<string, AssetFile>> = {}
    for (const [resolution, rawFormats] of Object.entries(rawVariants)) {
      if (!isJsonObject(rawFormats)) continue
      const formats: Record<string, AssetFile> = {}
      for (const [format, rawFile] of Object.entries(rawFormats)) {
        if (format === 'include' || MODEL_FORMATS.has(format.toLowerCase())) continue
        const file = parseAssetFile(rawFile)
        if (file) formats[format] = file
      }
      if (Object.keys(formats).length > 0) variants[resolution] = formats
    }

    if (Object.keys(variants).length === 0) continue
    maps.push({ key, label: mapLabel(key), variants })
  }

  return maps.sort((a, b) => mapOrder(a.key) - mapOrder(b.key) || a.key.localeCompare(b.key))
}

export function formatOptions(maps: readonly TextureMap[]): string[] {
  const formats = new Set<string>()
  for (const map of maps) {
    for (const byFormat of Object.values(map.variants)) {
      for (const format of Object.keys(byFormat)) formats.add(format)
    }
  }
  return [...formats].sort((a, b) => {
    const ai = FORMAT_ORDER.indexOf(a.toLowerCase())
    const bi = FORMAT_ORDER.indexOf(b.toLowerCase())
    if (ai === -1 && bi === -1) return a.localeCompare(b)
    if (ai === -1) return 1
    if (bi === -1) return -1
    return ai - bi
  })
}

export function resolutionOptions(maps: readonly TextureMap[]): string[] {
  const resolutions = new Set<string>()
  for (const map of maps) {
    for (const resolution of Object.keys(map.variants)) resolutions.add(resolution)
  }
  return [...resolutions].sort((a, b) => {
    const an = Number.parseInt(a, 10)
    const bn = Number.parseInt(b, 10)
    const aValid = Number.isFinite(an) && /^\d+[kK]?$/.test(a)
    const bValid = Number.isFinite(bn) && /^\d+[kK]?$/.test(b)
    if (aValid && bValid && an !== bn) return an - bn
    if (aValid !== bValid) return aValid ? -1 : 1
    return a.localeCompare(b)
  })
}

export function formatLabel(format: string): string {
  return format.toUpperCase()
}

export function resolutionLabel(resolution: string): string {
  return resolution.toUpperCase()
}

export function fileFor(
  map: TextureMap,
  resolution: string,
  format: string,
): AssetFile | null {
  return map.variants[resolution]?.[format] ?? null
}

export function availableMapKeys(
  maps: readonly TextureMap[],
  resolution: string,
  format: string,
): string[] {
  return maps.filter((map) => fileFor(map, resolution, format) !== null).map((map) => map.key)
}

export function defaultFormat(maps: readonly TextureMap[]): string {
  const formats = formatOptions(maps)
  for (const preferred of ['jpg', 'jpeg', 'png', 'exr']) {
    const match = formats.find((format) => format.toLowerCase() === preferred)
    if (match) return match
  }
  return formats[0] ?? ''
}

export function defaultResolution(maps: readonly TextureMap[]): string {
  const resolutions = resolutionOptions(maps)
  for (const preferred of ['1k', '2k']) {
    const match = resolutions.find((resolution) => resolution.toLowerCase() === preferred)
    if (match) return match
  }
  return resolutions[0] ?? ''
}

const PREFERRED_DEFAULT_MAPS = [
  'Diffuse',
  'diff',
  'diffuse',
  'BaseColor',
  'albedo',
  'nor_gl',
  'arm',
]

export function defaultSelectedMaps(
  maps: readonly TextureMap[],
  resolution: string,
  format: string,
  maxFileBytes: number,
): Set<string> {
  const available = maps.filter((map) => {
    const file = fileFor(map, resolution, format)
    return file !== null && file.size <= maxFileBytes
  })
  const preferred = available.filter((map) => PREFERRED_DEFAULT_MAPS.includes(map.key))
  const chosen = preferred.length > 0 ? preferred : available
  return new Set(chosen.map((map) => map.key))
}

export function pruneSelectedMaps(
  selected: ReadonlySet<string>,
  maps: readonly TextureMap[],
  resolution: string,
  format: string,
  maxFileBytes: number,
): Set<string> {
  const available = new Set(availableMapKeys(maps, resolution, format))
  if (selected.size === 0) return new Set()
  const next = new Set<string>()
  for (const key of selected) {
    if (!available.has(key)) continue
    const map = maps.find((entry) => entry.key === key)
    const file = map ? fileFor(map, resolution, format) : null
    if (file && file.size <= maxFileBytes) next.add(key)
  }
  return next.size > 0 ? next : defaultSelectedMaps(maps, resolution, format, maxFileBytes)
}

function stripExtension(name: string): string {
  return name.replace(/\.[A-Za-z0-9]{1,10}$/, '')
}

function extensionOf(name: string, format: string): string {
  const match = /\.([A-Za-z0-9]{1,10})$/.exec(name)
  return match ? `.${match[1].toLowerCase()}` : `.${format.toLowerCase()}`
}

export function sanitizeFileName(url: string, format: string, fallback: string): string {
  let basename = ''
  try {
    const path = new URL(url).pathname
    basename = path.split('/').filter(Boolean).pop() ?? ''
  } catch {
    basename = ''
  }

  let name = basename
  try {
    name = decodeURIComponent(basename)
  } catch {
    // Keep the encoded name when it is not valid percent-encoding.
  }
  name = name
    .replace(/[^A-Za-z0-9._-]+/g, '_')
    .replace(/^[._-]+/, '')
    .replace(/_{2,}/g, '_')

  if (!name) {
    name = fallback.replace(/[^A-Za-z0-9._-]+/g, '_').replace(/^[._-]+/, '') || 'texture'
  }
  if (!/\.[A-Za-z0-9]{1,10}$/.test(name)) {
    name = `${name}.${format.toLowerCase()}`
  }
  return name
}

function uniqueFileName(base: string, format: string, used: Set<string>): string {
  const extension = extensionOf(base, format)
  const stem = stripExtension(base)
  let candidate = `${stem}${extension}`
  let suffix = 2
  while (used.has(candidate.toLowerCase())) {
    candidate = `${stem}-${suffix}${extension}`
    suffix += 1
  }
  used.add(candidate.toLowerCase())
  return candidate
}

export function buildSelectedFiles(
  maps: readonly TextureMap[],
  resolution: string,
  format: string,
  selected: ReadonlySet<string>,
  assetId: string,
): SelectedMapFile[] {
  const used = new Set<string>()
  const files: SelectedMapFile[] = []

  for (const map of maps) {
    if (!selected.has(map.key)) continue
    const file = fileFor(map, resolution, format)
    if (!file) continue
    const base = sanitizeFileName(
      file.url,
      format,
      `${assetId}_${map.key}_${resolution}`,
    )
    files.push({
      key: map.key,
      label: map.label,
      format,
      resolution,
      fileName: uniqueFileName(base, format, used),
      url: file.url,
      size: file.size,
      ...(file.md5 === undefined ? {} : { md5: file.md5 }),
    })
  }

  return files
}

export function totalBytes(files: readonly { size: number }[]): number {
  return files.reduce((sum, file) => sum + file.size, 0)
}

export type DestinationResult =
  | { ok: true; root: string }
  | { ok: false; message: string }

export function normalizeDestinationRoot(input: string): DestinationResult {
  const trimmed = input.trim()
  if (trimmed.length === 0) {
    return { ok: false, message: 'Enter a destination folder, for example PolyHaven.' }
  }
  if (trimmed.includes('\\')) {
    return { ok: false, message: 'Use forward slashes in the destination folder.' }
  }
  if (/[\u0000-\u001f\u007f]/.test(trimmed)) {
    return { ok: false, message: 'The destination folder contains control characters.' }
  }

  const segments = trimmed
    .replace(/^\/+/, '')
    .replace(/\/+$/, '')
    .split('/')
    .filter((segment, index, all) => segment.length > 0 || index === all.length - 1)

  if (segments.length === 0 || segments.every((segment) => segment.length === 0)) {
    return { ok: false, message: 'Enter a folder below the workspace root, not the root itself.' }
  }

  for (const segment of segments) {
    if (segment.length === 0) {
      return { ok: false, message: 'Use single slashes between folder names.' }
    }
    if (segment === '.' || segment === '..') {
      return { ok: false, message: 'The destination folder cannot contain "." or "..".' }
    }
    if (segment.toLowerCase() === 'exo.json' || segment.toLowerCase() === '.exo') {
      return { ok: false, message: 'That path is reserved by Exo.' }
    }
    if (segment.includes(':')) {
      return { ok: false, message: 'The destination folder cannot contain a drive letter.' }
    }
    if (new TextEncoder().encode(segment).byteLength > SEGMENT_MAX_LENGTH) {
      return { ok: false, message: 'A destination folder name is longer than 255 bytes.' }
    }
  }

  const root = segments.join('/')
  if (root.length > DESTINATION_MAX_LENGTH) {
    return { ok: false, message: 'The destination folder path is too long.' }
  }
  return { ok: true, root }
}

export function workspacePath(...segments: readonly string[]): string {
  return `/${segments.filter((segment) => segment.length > 0).join('/')}`
}

export function folderNameFor(assetId: string, attempt: number): string {
  const base = assetId.replace(/[^a-z0-9._-]+/gi, '_').replace(/^[._-]+/, '') || 'material'
  return attempt === 0 ? base : `${base}-${attempt + 1}`
}

export function folderCandidate(root: string, assetId: string, attempt: number): string {
  return workspacePath(root, folderNameFor(assetId, attempt))
}

export const MAX_FOLDER_ATTEMPTS_VALUE = MAX_FOLDER_ATTEMPTS

export function buildMetadata(options: MetadataOptions): JsonObject {
  const { assetId, info, files, format, resolution, folder, maps, savedAt, pluginVersion } =
    options
  return {
    schemaVersion: 1,
    generator: {
      name: 'Poly Haven Materials',
      pluginId: 'com.mode777.polyhaven',
      version: pluginVersion,
    },
    savedAt: savedAt.toISOString(),
    source: {
      provider: 'Poly Haven',
      api: 'https://api.polyhaven.com',
      site: `https://polyhaven.com/a/${encodeURIComponent(assetId)}`,
      assetId,
      license: 'CC0',
      attribution: 'Poly Haven (polyhaven.com), CC0',
    },
    selection: {
      format,
      resolution,
      folder,
      maps: maps.map((map) => ({
        key: map.key,
        label: map.label,
        file: map.fileName,
        format: map.format,
        resolution: map.resolution,
        size: map.size,
        url: map.url,
        ...(map.md5 === undefined ? {} : { md5: map.md5 }),
      })),
    },
    asset: info,
    files,
  }
}

export function metadataText(metadata: JsonObject): string {
  return `${JSON.stringify(metadata, null, 2)}\n`
}
