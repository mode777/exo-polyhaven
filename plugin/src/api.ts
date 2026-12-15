/**
 * Minimal, defensive client for the public Poly Haven API.
 *
 * The API is unauthenticated and CORS-enabled. Responses are treated as
 * untrusted JSON: every field the UI depends on is validated, and unknown
 * fields are preserved only in the raw metadata saved with a download.
 */

export const POLYHAVEN_API = 'https://api.polyhaven.com'
export const POLYHAVEN_SITE = 'https://polyhaven.com'
export const POLYHAVEN_LICENSE = 'CC0'

const ASSETS_URL = `${POLYHAVEN_API}/assets?t=textures`
const REQUEST_TIMEOUT_MS = 30_000

export type JsonObject = Record<string, unknown>

export type PolyHavenErrorCode = 'network' | 'http' | 'invalid-response' | 'timeout'

export class PolyHavenError extends Error {
  readonly code: PolyHavenErrorCode
  readonly status?: number

  constructor(code: PolyHavenErrorCode, message: string, status?: number) {
    super(message)
    this.name = 'PolyHavenError'
    this.code = code
    if (status !== undefined) this.status = status
  }
}

export interface MaterialSummary {
  id: string
  name: string
  category: string
  categories: string[]
  tags: string[]
  authors: Record<string, string>
  description: string
  dimensions: [number, number] | null
  maxResolution: [number, number] | null
  downloadCount: number
  datePublished: number
  thumbnailUrl: string
}

export interface AssetFile {
  size: number
  url: string
  md5?: string
}

export function isJsonObject(value: unknown): value is JsonObject {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function stringArray(value: unknown): string[] {
  if (!Array.isArray(value)) return []
  return value.filter((item): item is string => typeof item === 'string')
}

function numberPair(value: unknown): [number, number] | null {
  if (!Array.isArray(value) || value.length !== 2) return null
  const [width, height] = value
  if (
    typeof width !== 'number' ||
    typeof height !== 'number' ||
    !Number.isFinite(width) ||
    !Number.isFinite(height)
  ) {
    return null
  }
  return [width, height]
}

function stringRecord(value: unknown): Record<string, string> {
  if (!isJsonObject(value)) return {}
  const result: Record<string, string> = {}
  for (const [key, entry] of Object.entries(value)) {
    if (typeof entry === 'string') result[key] = entry
  }
  return result
}

function safeHttpUrl(value: unknown): string {
  if (typeof value !== 'string') return ''
  try {
    const url = new URL(value)
    return url.protocol === 'https:' ? url.toString() : ''
  } catch {
    return ''
  }
}

/** Parse one catalogue row. Returns null for an unusable entry. */
export function parseMaterialSummary(id: string, value: unknown): MaterialSummary | null {
  if (!/^[a-z0-9][a-z0-9_-]{0,127}$/.test(id) || !isJsonObject(value)) return null

  const categories = stringArray(value.categories)
  const rawName = typeof value.name === 'string' ? value.name.trim() : ''
  const name = rawName.length > 0 ? rawName : id.replace(/_/g, ' ')
  const description = typeof value.description === 'string' ? value.description : ''
  const downloadCount =
    typeof value.download_count === 'number' && Number.isFinite(value.download_count)
      ? value.download_count
      : 0
  const datePublished =
    typeof value.date_published === 'number' && Number.isFinite(value.date_published)
      ? value.date_published
      : 0

  return {
    id,
    name,
    category: categories[0] ?? 'Uncategorised',
    categories,
    tags: stringArray(value.tags),
    authors: stringRecord(value.authors),
    description,
    dimensions: numberPair(value.dimensions),
    maxResolution: numberPair(value.max_resolution),
    downloadCount,
    datePublished,
    thumbnailUrl: safeHttpUrl(value.thumbnail_url),
  }
}

/** Parse the full `/assets?t=textures` payload into stable, sorted rows. */
export function summarizeMaterials(payload: unknown): MaterialSummary[] {
  if (!isJsonObject(payload)) {
    throw new PolyHavenError('invalid-response', 'Poly Haven returned an unexpected catalogue.')
  }
  const materials: MaterialSummary[] = []
  for (const [id, value] of Object.entries(payload)) {
    const summary = parseMaterialSummary(id, value)
    if (summary) materials.push(summary)
  }
  if (materials.length === 0) {
    throw new PolyHavenError('invalid-response', 'The Poly Haven catalogue was empty.')
  }
  return materials
}

/** Extract a single downloadable file descriptor from a nested file map. */
export function parseAssetFile(value: unknown): AssetFile | null {
  if (!isJsonObject(value)) return null
  const url = safeHttpUrl(value.url)
  const size = value.size
  if (!url || typeof size !== 'number' || !Number.isFinite(size) || size < 0) return null
  const file: AssetFile = { size, url }
  if (typeof value.md5 === 'string' && /^[a-f0-9]{32}$/i.test(value.md5)) file.md5 = value.md5
  return file
}

async function fetchJson(url: string, signal: AbortSignal): Promise<unknown> {
  const timeout = new AbortController()
  const forwardAbort = () => timeout.abort(signal.reason)
  signal.addEventListener('abort', forwardAbort, { once: true })
  const timer = setTimeout(() => timeout.abort(new Error('timeout')), REQUEST_TIMEOUT_MS)

  try {
    let response: Response
    try {
      response = await fetch(url, {
        method: 'GET',
        mode: 'cors',
        credentials: 'omit',
        redirect: 'follow',
        referrerPolicy: 'no-referrer',
        headers: { accept: 'application/json' },
        signal: timeout.signal,
      })
    } catch (error) {
      if (signal.aborted) throw error
      if (timeout.signal.aborted) {
        throw new PolyHavenError('timeout', 'Poly Haven did not respond in time.')
      }
      throw new PolyHavenError(
        'network',
        'Poly Haven could not be reached. Check the network connection and try again.',
      )
    }

    if (!response.ok) {
      throw new PolyHavenError(
        'http',
        response.status === 404
          ? 'Poly Haven no longer lists this material.'
          : `Poly Haven returned HTTP ${response.status}.`,
        response.status,
      )
    }

    try {
      return (await response.json()) as unknown
    } catch (error) {
      if (signal.aborted) throw error
      if (timeout.signal.aborted) {
        throw new PolyHavenError('timeout', 'Poly Haven did not respond in time.')
      }
      throw new PolyHavenError('invalid-response', 'Poly Haven returned malformed JSON.')
    }
  } finally {
    clearTimeout(timer)
    signal.removeEventListener('abort', forwardAbort)
  }
}

export async function fetchMaterials(signal: AbortSignal): Promise<MaterialSummary[]> {
  return summarizeMaterials(await fetchJson(ASSETS_URL, signal))
}

export async function fetchMaterialInfo(id: string, signal: AbortSignal): Promise<JsonObject> {
  const payload = await fetchJson(
    `${POLYHAVEN_API}/info/${encodeURIComponent(id)}`,
    signal,
  )
  if (!isJsonObject(payload)) {
    throw new PolyHavenError('invalid-response', 'Poly Haven returned malformed material info.')
  }
  return payload
}

export async function fetchMaterialFiles(id: string, signal: AbortSignal): Promise<JsonObject> {
  const payload = await fetchJson(
    `${POLYHAVEN_API}/files/${encodeURIComponent(id)}`,
    signal,
  )
  if (!isJsonObject(payload)) {
    throw new PolyHavenError('invalid-response', 'Poly Haven returned malformed file data.')
  }
  return payload
}

export function materialPageUrl(id: string): string {
  return `${POLYHAVEN_SITE}/a/${encodeURIComponent(id)}`
}
