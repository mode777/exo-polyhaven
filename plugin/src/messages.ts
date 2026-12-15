import { ExoProtocolError } from '@exo/plugin-sdk'
import { PolyHavenError } from './api'
import { SaveError, errorCode } from './saver'

function isAbort(error: unknown): boolean {
  if (error instanceof DOMException && error.name === 'AbortError') return true
  if (error instanceof Error && error.name === 'AbortError') return true
  return errorCode(error) === 'aborted'
}

export function describeMaterialError(error: unknown): string {
  if (error instanceof PolyHavenError) return error.message
  if (isAbort(error)) return 'The request was cancelled.'
  if (error instanceof Error && error.message) return error.message
  return 'The Poly Haven request failed.'
}

export function describeSaveError(error: unknown): string {
  if (error instanceof SaveError) {
    const note =
      !error.rolledBack && error.folder
        ? ` Some files may remain in ${error.folder}.`
        : ''
    if (error.code === 'aborted') {
      return error.rolledBack
        ? 'Download cancelled. The new folder was removed.'
        : `Download cancelled.${note}`
    }
    if (error.code === 'quota-exceeded') {
      return `The workspace file budget is full. Delete an older Poly Haven download or choose fewer or smaller maps.${note}`
    }
    if (error.code === 'permission-denied') {
      return `Exo denied the workspace write. Make sure the workspace is writable and the plugin permissions are approved.${note}`
    }
    if (error.code === 'unsupported-message' || error.code === 'unsupported') {
      return `This Exo version does not support workspace file operations. Update Exo and try again.${note}`
    }
    if (error.code === 'rate-limited') {
      return `Exo is rate-limiting file operations. Wait a moment and try again.${note}`
    }
    if (error.code === 'too-large') return error.message
    return `${error.message}${note}`
  }

  if (error instanceof ExoProtocolError) {
    switch (error.code) {
      case 'quota-exceeded':
        return 'The workspace file budget is full. Delete an older Poly Haven download or choose fewer or smaller maps.'
      case 'permission-denied':
        return 'Exo denied the workspace write. Make sure the workspace is writable and the plugin permissions are approved.'
      case 'unsupported-message':
        return 'This Exo version does not support workspace file operations. Update Exo and try again.'
      case 'rate-limited':
        return 'Exo is rate-limiting file operations. Wait a moment and try again.'
      case 'too-large':
        return 'A selected map exceeds the workspace write limit. Choose a smaller resolution or format.'
      case 'closed':
        return 'The panel was closed before the download finished.'
      default:
        return error.message || 'The material could not be saved.'
    }
  }

  if (isAbort(error)) return 'Download cancelled.'
  if (error instanceof Error && error.message) return error.message
  return 'The material could not be saved.'
}
