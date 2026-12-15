/**
 * Download and save orchestration.
 *
 * Every save creates a fresh folder, writes the selected texture maps as
 * create-only files, and writes one metadata.json built from the Poly Haven API
 * responses. A failure rolls the new folder back so a partial download is not
 * left behind.
 */

import {
  MAX_WORKSPACE_FILE_BYTES,
  type WorkspaceFileWriteOptions,
  type WorkspaceFileWriteResult,
} from '@exo/plugin-sdk'
import type { JsonObject } from './api'
import {
  MAX_FOLDER_ATTEMPTS_VALUE,
  buildMetadata,
  folderCandidate,
  metadataText,
  totalBytes,
  type SelectedMapFile,
} from './material'

/** Reserve a little headroom in the shell's 64 MiB per-plugin workspace budget. */
export const MAX_SAVE_TOTAL_BYTES = 60 * 1024 * 1024
const DOWNLOAD_TIMEOUT_MS = 120_000

export interface WorkspaceWriter {
  exists(path: string): Promise<boolean>
  mkdir(path: string, options?: { recursive?: boolean }): Promise<{ path: string }>
  writeFile(
    path: string,
    content: string | ArrayBuffer | ArrayBufferView,
    options?: WorkspaceFileWriteOptions,
  ): Promise<WorkspaceFileWriteResult>
  deleteFile(path: string): Promise<{ path: string }>
  deleteDirectory(path: string): Promise<{ path: string }>
}

export type SaveStage = 'preparing' | 'downloading' | 'writing' | 'rollback' | 'done'

export interface SaveProgress {
  stage: SaveStage
  message: string
  completedFiles: number
  totalFiles: number
  completedBytes: number
  totalBytes: number
}

export interface SaveMaterialOptions {
  writer: WorkspaceWriter
  root: string
  assetId: string
  info: JsonObject
  files: JsonObject
  format: string
  resolution: string
  maps: readonly SelectedMapFile[]
  maxFileBytes?: number
  maxTotalBytes?: number
  signal: AbortSignal
  onProgress?: (progress: SaveProgress) => void
  fetchBytes?: (url: string, signal: AbortSignal, maxBytes: number) => Promise<ArrayBuffer>
  now?: () => Date
  pluginVersion?: string
}

export interface SavedFile {
  path: string
  size: number
}

export interface SaveMaterialResult {
  folder: string
  metadataPath: string
  files: SavedFile[]
  totalBytes: number
}

export class SaveError extends Error {
  readonly code: string
  readonly rolledBack: boolean
  readonly folder: string

  constructor(
    message: string,
    options: { code?: string; rolledBack?: boolean; folder?: string; cause?: unknown } = {},
  ) {
    super(message, options.cause === undefined ? undefined : { cause: options.cause })
    this.name = 'SaveError'
    this.code = options.code ?? 'internal'
    this.rolledBack = options.rolledBack ?? false
    this.folder = options.folder ?? ''
  }
}

export function errorCode(error: unknown): string {
  if (error && typeof error === 'object') {
    const code = (error as { code?: unknown }).code
    if (typeof code === 'string') return code
  }
  return 'internal'
}

function abortError(signal: AbortSignal): SaveError {
  return new SaveError('Download cancelled.', {
    code: 'aborted',
    cause: signal.reason,
  })
}

function checkAbort(signal: AbortSignal): void {
  if (signal.aborted) throw abortError(signal)
}

async function allocateFolder(
  writer: WorkspaceWriter,
  root: string,
  assetId: string,
  signal: AbortSignal,
): Promise<string> {
  for (let attempt = 0; attempt < MAX_FOLDER_ATTEMPTS_VALUE; attempt += 1) {
    checkAbort(signal)
    const folder = folderCandidate(root, assetId, attempt)
    if (await writer.exists(folder)) continue
    try {
      await writer.mkdir(folder, { recursive: true })
      return folder
    } catch (error) {
      if (errorCode(error) === 'already-exists') continue
      throw error
    }
  }
  throw new SaveError('Could not find a free folder name for this material.', {
    code: 'already-exists',
  })
}

async function rollback(
  writer: WorkspaceWriter,
  folder: string,
  written: readonly string[],
): Promise<boolean> {
  let ok = true
  for (const path of [...written].reverse()) {
    try {
      await writer.deleteFile(path)
    } catch {
      ok = false
    }
  }
  try {
    await writer.deleteDirectory(folder)
  } catch {
    ok = false
  }
  return ok
}

function headerNumber(response: Response, name: string): number | null {
  const raw = response.headers.get(name)
  if (!raw) return null
  const value = Number(raw)
  return Number.isFinite(value) && value >= 0 ? value : null
}

/**
 * Fetch one map into memory. The declared length is checked before the body is
 * read so an oversized file fails without consuming memory.
 */
export async function downloadBytes(
  url: string,
  signal: AbortSignal,
  maxBytes: number,
): Promise<ArrayBuffer> {
  const controller = new AbortController()
  const forwardAbort = () => controller.abort(signal.reason)
  signal.addEventListener('abort', forwardAbort, { once: true })
  const timer = setTimeout(() => controller.abort(new Error('timeout')), DOWNLOAD_TIMEOUT_MS)

  try {
    let response: Response
    try {
      response = await fetch(url, {
        method: 'GET',
        mode: 'cors',
        credentials: 'omit',
        redirect: 'follow',
        referrerPolicy: 'no-referrer',
        signal: controller.signal,
      })
    } catch (error) {
      if (signal.aborted) throw abortError(signal)
      if (controller.signal.aborted) {
        throw new SaveError('The map download timed out.', { code: 'timeout', cause: error })
      }
      throw new SaveError(
        'A map could not be downloaded from Poly Haven. Check the network connection and try again.',
        { code: 'network', cause: error },
      )
    }

    if (!response.ok) {
      throw new SaveError(`Poly Haven returned HTTP ${response.status} for a map.`, {
        code: 'http',
      })
    }

    const declared = headerNumber(response, 'content-length')
    if (declared !== null && declared > maxBytes) {
      throw new SaveError(
        `A map is ${formatLimit(declared)} and the workspace write limit is ${formatLimit(maxBytes)}.`,
        { code: 'too-large' },
      )
    }

    let bytes: ArrayBuffer
    try {
      bytes = await response.arrayBuffer()
    } catch (error) {
      if (signal.aborted) throw abortError(signal)
      if (controller.signal.aborted) {
        throw new SaveError('The map download timed out.', { code: 'timeout', cause: error })
      }
      throw new SaveError('A map download was interrupted.', { code: 'network', cause: error })
    }

    if (signal.aborted) throw abortError(signal)
    if (bytes.byteLength === 0) {
      throw new SaveError('Poly Haven returned an empty map file.', { code: 'invalid-response' })
    }
    if (bytes.byteLength > maxBytes) {
      throw new SaveError(
        `A map is ${formatLimit(bytes.byteLength)} and the workspace write limit is ${formatLimit(maxBytes)}.`,
        { code: 'too-large' },
      )
    }
    return bytes
  } finally {
    clearTimeout(timer)
    signal.removeEventListener('abort', forwardAbort)
  }
}

function formatLimit(bytes: number): string {
  if (bytes >= 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`
  if (bytes >= 1024) return `${Math.round(bytes / 1024)} KB`
  return `${bytes} B`
}

export async function saveMaterial(options: SaveMaterialOptions): Promise<SaveMaterialResult> {
  const {
    writer,
    root,
    assetId,
    info,
    files,
    format,
    resolution,
    maps,
    maxFileBytes = MAX_WORKSPACE_FILE_BYTES,
    maxTotalBytes = MAX_SAVE_TOTAL_BYTES,
    signal,
    onProgress,
    fetchBytes = downloadBytes,
    now = () => new Date(),
    pluginVersion = '0.1.1',
  } = options

  const limit = Math.min(maxFileBytes, MAX_WORKSPACE_FILE_BYTES)
  const selectedBytes = totalBytes(maps)

  if (maps.length === 0) {
    throw new SaveError('Select at least one map to download.', { code: 'invalid-selection' })
  }
  if (selectedBytes > maxTotalBytes) {
    throw new SaveError(
      `The selected maps total ${formatLimit(selectedBytes)}; this plugin saves at most ${formatLimit(maxTotalBytes)} per download. Choose a smaller resolution or fewer maps.`,
      { code: 'too-large' },
    )
  }
  for (const map of maps) {
    if (map.size > limit) {
      throw new SaveError(
        `${map.label} is ${formatLimit(map.size)} and the workspace write limit is ${formatLimit(limit)}. Choose a smaller resolution or format.`,
        { code: 'too-large' },
      )
    }
  }

  checkAbort(signal)
  onProgress?.({
    stage: 'preparing',
    message: 'Creating a new material folder…',
    completedFiles: 0,
    totalFiles: maps.length + 1,
    completedBytes: 0,
    totalBytes: selectedBytes,
  })

  let folder = ''
  const written: string[] = []
  let completedBytes = 0

  try {
    folder = await allocateFolder(writer, root, assetId, signal)
    const saved: SavedFile[] = []

    for (const [index, map] of maps.entries()) {
      checkAbort(signal)
      onProgress?.({
        stage: 'downloading',
        message: `Downloading ${map.label} (${index + 1}/${maps.length})…`,
        completedFiles: index,
        totalFiles: maps.length + 1,
        completedBytes,
        totalBytes: selectedBytes,
      })

      const bytes = await fetchBytes(map.url, signal, limit)
      checkAbort(signal)

      onProgress?.({
        stage: 'writing',
        message: `Saving ${map.fileName}…`,
        completedFiles: index,
        totalFiles: maps.length + 1,
        completedBytes,
        totalBytes: selectedBytes,
      })

      const path = `${folder}/${map.fileName}`
      await writer.writeFile(path, bytes, { create: true, replace: false })
      written.push(path)
      saved.push({ path, size: bytes.byteLength })
      completedBytes += bytes.byteLength

      onProgress?.({
        stage: 'writing',
        message: `Saved ${map.fileName}`,
        completedFiles: index + 1,
        totalFiles: maps.length + 1,
        completedBytes,
        totalBytes: selectedBytes,
      })
    }

    checkAbort(signal)
    const metadata = buildMetadata({
      assetId,
      info,
      files,
      format,
      resolution,
      folder,
      maps,
      savedAt: now(),
      pluginVersion,
    })
    const text = metadataText(metadata)
    const metadataPath = `${folder}/metadata.json`

    onProgress?.({
      stage: 'writing',
      message: 'Writing metadata.json…',
      completedFiles: maps.length,
      totalFiles: maps.length + 1,
      completedBytes,
      totalBytes: selectedBytes,
    })

    await writer.writeFile(metadataPath, text, { create: true, replace: false })
    written.push(metadataPath)
    checkAbort(signal)

    onProgress?.({
      stage: 'done',
      message: `Saved ${maps.length} ${maps.length === 1 ? 'map' : 'maps'} to ${folder}`,
      completedFiles: maps.length + 1,
      totalFiles: maps.length + 1,
      completedBytes,
      totalBytes: selectedBytes,
    })

    return { folder, metadataPath, files: saved, totalBytes: completedBytes }
  } catch (error) {
    onProgress?.({
      stage: 'rollback',
      message: 'Cleaning up the partial download…',
      completedFiles: 0,
      totalFiles: maps.length + 1,
      completedBytes: 0,
      totalBytes: selectedBytes,
    })
    const rolledBack = folder ? await rollback(writer, folder, written) : true
    if (error instanceof SaveError) {
      throw new SaveError(error.message, {
        code: error.code,
        rolledBack,
        folder,
        cause: error,
      })
    }
    throw new SaveError('The material could not be saved.', {
      code: errorCode(error),
      rolledBack,
      folder,
      cause: error,
    })
  }
}
