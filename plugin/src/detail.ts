import { MAX_WORKSPACE_FILE_BYTES, type ViewClient } from '@exo/plugin-sdk'
import {
  fetchMaterialFiles,
  fetchMaterialInfo,
  isJsonObject,
  type JsonObject,
  type MaterialSummary,
} from './api'
import {
  buildSelectedFiles,
  defaultFormat,
  defaultResolution,
  defaultSelectedMaps,
  fileFor,
  formatLabel,
  formatOptions,
  normalizeDestinationRoot,
  pruneSelectedMaps,
  resolutionLabel,
  resolutionOptions,
  textureMaps,
  totalBytes,
  type TextureMap,
} from './material'
import { MAX_SAVE_TOTAL_BYTES, saveMaterial, type SaveMaterialResult } from './saver'
import { describeMaterialError, describeSaveError } from './messages'
import {
  formatBytes,
  formatCount,
  formatDate,
  formatDimensions,
  formatMaxResolution,
} from './format'
import {
  create,
  getElement,
  readStoredDestination,
  show,
  storeDestination,
} from './dom'

const PRIMARY_IMAGE = (id: string) =>
  `https://cdn.polyhaven.com/asset_img/primary/${encodeURIComponent(id)}.png?width=128&height=128&format=webp`

export interface DetailDeps {
  client: ViewClient
  pluginVersion: string
  onBack: () => void
}

function numberField(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) ? value : null
}

function stringField(value: unknown): string | null {
  return typeof value === 'string' && value.trim().length > 0 ? value : null
}

function namesFrom(value: unknown, fallback: Record<string, string>): string {
  const names = isJsonObject(value) ? Object.keys(value) : Object.keys(fallback)
  return names.length > 0 ? names.join(', ') : 'Unknown'
}

export class MaterialDetail {
  private readonly client: ViewClient
  private readonly pluginVersion: string
  private readonly maxFileBytes: number
  private readonly workspaceReady: boolean
  private readonly onBack: () => void

  private readonly detail = getElement<HTMLElement>('detail')
  private readonly scroll = getElement<HTMLElement>('detail-scroll')
  private readonly loading = getElement<HTMLElement>('detail-loading')
  private readonly errorBox = getElement<HTMLElement>('detail-error')
  private readonly errorMessage = getElement<HTMLElement>('detail-error-message')
  private readonly body = getElement<HTMLElement>('detail-body')
  private readonly thumb = getElement<HTMLImageElement>('detail-thumb')
  private readonly titleLine = getElement<HTMLElement>('detail-title')
  private readonly idLine = getElement<HTMLElement>('detail-id')
  private readonly description = getElement<HTMLElement>('detail-description')
  private readonly meta = getElement<HTMLElement>('detail-meta')
  private readonly form = getElement<HTMLElement>('download-form')
  private readonly formatOptions = getElement<HTMLElement>('format-options')
  private readonly resolutionOptions = getElement<HTMLElement>('resolution-options')
  private readonly mapList = getElement<HTMLElement>('map-list')
  private readonly mapNote = getElement<HTMLElement>('map-note')
  private readonly selectAllButton = getElement<HTMLButtonElement>('select-all')
  private readonly selectNoneButton = getElement<HTMLButtonElement>('select-none')
  private readonly destination = getElement<HTMLInputElement>('destination')
  private readonly estimate = getElement<HTMLElement>('estimate')
  private readonly downloadButton = getElement<HTMLButtonElement>('download')
  private readonly cancelButton = getElement<HTMLButtonElement>('cancel')
  private readonly progress = getElement<HTMLElement>('progress')
  private readonly progressBar = getElement<HTMLElement>('progress-bar')
  private readonly saveStatus = getElement<HTMLElement>('save-status')
  private readonly saveSuccess = getElement<HTMLElement>('save-success')
  private readonly savedPath = getElement<HTMLElement>('saved-path')
  private readonly openMetadataButton = getElement<HTMLButtonElement>('open-metadata')
  private readonly backButton = getElement<HTMLButtonElement>('back')
  private readonly barRetry = getElement<HTMLButtonElement>('detail-retry')
  private readonly errorRetry = getElement<HTMLButtonElement>('detail-error-retry')

  private current: MaterialSummary | null = null
  private info: JsonObject | null = null
  private files: JsonObject | null = null
  private maps: TextureMap[] = []
  private format = ''
  private resolution = ''
  private selected = new Set<string>()
  private loadController: AbortController | null = null
  private saveController: AbortController | null = null
  private loadSequence = 0
  private saving = false
  private disposed = false
  private savedResult: SaveMaterialResult | null = null

  constructor(deps: DetailDeps) {
    this.client = deps.client
    this.pluginVersion = deps.pluginVersion
    this.onBack = deps.onBack
    this.maxFileBytes = (() => {
      const limit = this.client.limits.maxFileSize
      return Number.isFinite(limit) && limit > 0
        ? Math.min(limit, MAX_WORKSPACE_FILE_BYTES)
        : MAX_WORKSPACE_FILE_BYTES
    })()
    this.workspaceReady =
      this.client.capabilities.workspaceFiles &&
      this.client.initialization.permissions.includes('workspace:files')

    if (!this.workspaceReady) {
      this.setStatus(
        'This Exo shell cannot write workspace files, so downloads are disabled. Update Exo and approve the workspace file permission.',
        'error',
      )
    }

    this.bindEvents()
    const stored = readStoredDestination()
    if (stored) this.destination.value = stored
  }

  get visible(): boolean {
    return !this.detail.hidden
  }

  get busy(): boolean {
    return this.saving
  }

  show(material: MaterialSummary): void {
    if (this.saving || this.disposed) return

    this.loadController?.abort()
    this.loadSequence += 1
    this.current = material
    this.info = null
    this.files = null
    this.maps = []
    this.format = ''
    this.resolution = ''
    this.selected.clear()
    this.savedResult = null

    this.thumb.hidden = false
    this.thumb.src = PRIMARY_IMAGE(material.id)
    this.thumb.alt = `${material.name} thumbnail`
    this.titleLine.textContent = material.name
    this.idLine.textContent = material.id
    this.description.textContent = material.description
    this.renderMeta()
    this.clearStatus()
    show(this.saveSuccess, false)
    show(this.progress, false)
    this.scroll.scrollTop = 0
    this.showLoading()
    void this.load(material)
  }

  hide(): void {
    this.loadController?.abort()
    this.loadSequence += 1
  }

  dispose(): void {
    this.disposed = true
    this.loadController?.abort()
    this.saveController?.abort()
  }

  private bindEvents(): void {
    this.backButton.addEventListener('click', () => {
      if (this.saving) return
      this.onBack()
    })

    this.formatOptions.addEventListener('change', (event) => {
      const input = event.target
      if (!(input instanceof HTMLInputElement) || input.type !== 'radio') return
      this.format = input.value
      this.optionChanged()
    })

    this.resolutionOptions.addEventListener('change', (event) => {
      const input = event.target
      if (!(input instanceof HTMLInputElement) || input.type !== 'radio') return
      this.resolution = input.value
      this.optionChanged()
    })

    this.mapList.addEventListener('change', (event) => {
      const input = event.target
      if (!(input instanceof HTMLInputElement) || input.type !== 'checkbox') return
      if (input.checked) this.selected.add(input.value)
      else this.selected.delete(input.value)
      this.updateEstimate()
    })

    this.selectAllButton.addEventListener('click', () => {
      if (this.saving) return
      this.selected = new Set(
        this.maps
          .filter((map) => {
            const file = fileFor(map, this.resolution, this.format)
            return file !== null && file.size <= this.maxFileBytes
          })
          .map((map) => map.key),
      )
      this.renderMapList()
      this.updateEstimate()
    })

    this.selectNoneButton.addEventListener('click', () => {
      if (this.saving) return
      this.selected.clear()
      this.renderMapList()
      this.updateEstimate()
    })

    this.errorRetry.addEventListener('click', () => {
      if (this.current) void this.load(this.current)
    })

    this.barRetry.addEventListener('click', () => {
      if (this.current) void this.load(this.current)
    })

    // The plugin frame is sandboxed without allow-forms, so native form
    // submission is blocked. Buttons and explicit Enter handling do the work.
    this.downloadButton.addEventListener('click', () => {
      void this.submit()
    })

    this.destination.addEventListener('keydown', (event) => {
      if (event.key !== 'Enter') return
      event.preventDefault()
      void this.submit()
    })

    this.cancelButton.addEventListener('click', () => {
      if (!this.saveController) return
      this.cancelButton.disabled = true
      this.setStatus('Cancelling…', 'pending')
      this.saveController.abort()
    })

    this.openMetadataButton.addEventListener('click', () => {
      void this.openMetadata()
    })

    this.thumb.addEventListener('error', () => {
      this.thumb.hidden = true
    })
  }

  private showLoading(): void {
    show(this.loading, true)
    show(this.body, false)
    show(this.errorBox, false)
    show(this.barRetry, false)
  }

  private showLoadError(message: string): void {
    this.errorMessage.textContent = message
    show(this.loading, false)
    show(this.body, false)
    show(this.errorBox, true)
    show(this.barRetry, true)
  }

  private async load(material: MaterialSummary): Promise<void> {
    this.loadController?.abort()
    const controller = new AbortController()
    this.loadController = controller
    const sequence = ++this.loadSequence

    this.showLoading()
    this.clearStatus()
    show(this.saveSuccess, false)
    show(this.progress, false)

    try {
      const [info, files] = await Promise.all([
        fetchMaterialInfo(material.id, controller.signal),
        fetchMaterialFiles(material.id, controller.signal),
      ])
      if (this.disposed || controller.signal.aborted || sequence !== this.loadSequence) return

      const maps = textureMaps(files)
      if (maps.length === 0) {
        throw new Error('Poly Haven has no downloadable texture maps for this material.')
      }

      this.info = info
      this.files = files
      this.maps = maps
      this.format = defaultFormat(maps)
      this.resolution = defaultResolution(maps)
      this.selected = defaultSelectedMaps(
        maps,
        this.resolution,
        this.format,
        this.maxFileBytes,
      )

      this.renderMeta()
      this.renderFormatOptions()
      this.renderResolutionOptions()
      this.renderMapList()
      this.updateEstimate()

      show(this.loading, false)
      show(this.body, true)
      show(this.errorBox, false)
      show(this.barRetry, true)
      this.titleLine.focus({ preventScroll: true })
    } catch (error) {
      if (this.disposed || controller.signal.aborted || sequence !== this.loadSequence) return
      this.showLoadError(describeMaterialError(error))
      show(this.barRetry, true)
    }
  }

  private optionChanged(): void {
    this.selected = pruneSelectedMaps(
      this.selected,
      this.maps,
      this.resolution,
      this.format,
      this.maxFileBytes,
    )
    this.renderMapList()
    this.updateEstimate()
  }

  private renderMeta(): void {
    const material = this.current
    if (!material) return
    const info = this.info ?? {}

    const category = stringField(info.category) ?? material.category
    const authors = namesFrom(info.authors, material.authors)
    const published = numberField(info.date_published) ?? material.datePublished
    const downloads = numberField(info.download_count) ?? material.downloadCount
    const tags = Array.isArray(info.tags)
      ? info.tags.filter((tag): tag is string => typeof tag === 'string').slice(0, 8)
      : material.tags.slice(0, 8)

    this.meta.replaceChildren()
    this.appendMeta('Category', category)
    this.appendMeta('Author', authors)
    this.appendMeta('Published', formatDate(published, this.client.initialization.locale))
    this.appendMeta('Physical size', formatDimensions(material.dimensions))
    this.appendMeta('Max resolution', formatMaxResolution(material.maxResolution))
    this.appendMeta('Downloads', formatCount(downloads))
    if (tags.length > 0) this.appendMeta('Tags', tags.slice(0, 6).join(', '))

    const link = create('a')
    link.href = `https://polyhaven.com/a/${encodeURIComponent(material.id)}`
    link.target = '_blank'
    link.rel = 'noreferrer'
    link.textContent = 'polyhaven.com'
    this.appendMeta('Source', link)
    this.appendMeta('License', 'CC0')
  }

  private appendMeta(label: string, value: string | Node): void {
    const dt = create('dt')
    dt.textContent = label
    const dd = create('dd')
    if (typeof value === 'string') dd.textContent = value
    else dd.append(value)
    this.meta.append(dt, dd)
  }

  private renderFormatOptions(): void {
    this.formatOptions.replaceChildren()
    for (const format of formatOptions(this.maps)) {
      const label = create('label', 'segment')
      const input = create('input')
      input.type = 'radio'
      input.name = 'polyhaven-format'
      input.value = format
      input.checked = format === this.format
      input.disabled = this.saving
      const text = create('span')
      text.textContent = formatLabel(format)
      label.append(input, text)
      this.formatOptions.append(label)
    }
  }

  private renderResolutionOptions(): void {
    this.resolutionOptions.replaceChildren()
    for (const resolution of resolutionOptions(this.maps)) {
      const label = create('label', 'segment')
      const input = create('input')
      input.type = 'radio'
      input.name = 'polyhaven-resolution'
      input.value = resolution
      input.checked = resolution === this.resolution
      input.disabled = this.saving
      const text = create('span')
      text.textContent = resolutionLabel(resolution)
      label.append(input, text)
      this.resolutionOptions.append(label)
    }
  }

  private renderMapList(): void {
    this.mapList.replaceChildren()
    const available = this.maps.filter(
      (map) => fileFor(map, this.resolution, this.format) !== null,
    )
    let overLimit = 0

    for (const map of this.maps) {
      const file = fileFor(map, this.resolution, this.format)
      const row = create('label', 'map-row')
      const input = create('input')
      input.type = 'checkbox'
      input.value = map.key
      input.checked = this.selected.has(map.key)

      const label = create('span', 'map-label')
      label.textContent = map.label

      const size = create('span', 'map-size')
      if (!file) {
        input.disabled = true
        row.classList.add('is-unavailable')
        size.textContent = '—'
        row.title = `${map.label} is not available in ${formatLabel(this.format)} at ${resolutionLabel(this.resolution)}.`
      } else if (file.size > this.maxFileBytes) {
        input.disabled = true
        row.classList.add('is-over-limit')
        size.textContent = `${formatBytes(file.size)} !`
        overLimit += 1
        row.title = `${map.label} is ${formatBytes(file.size)}, above the ${formatBytes(this.maxFileBytes)} workspace per-file limit. Choose a smaller resolution or format.`
      } else {
        input.disabled = this.saving
        size.textContent = formatBytes(file.size)
        row.title = `${map.label} · ${formatBytes(file.size)}`
      }

      row.append(input, label, size)
      this.mapList.append(row)
    }

    const notes = [
      `${available.length} of ${this.maps.length} maps available in ${formatLabel(this.format)} at ${resolutionLabel(this.resolution)}.`,
    ]
    if (overLimit > 0) {
      notes.push(
        `${overLimit} exceed${overLimit === 1 ? 's' : ''} the ${formatBytes(this.maxFileBytes)} per-file limit.`,
      )
    }
    this.mapNote.textContent = notes.join(' ')
  }

  private updateEstimate(): void {
    const material = this.current
    const files = material
      ? buildSelectedFiles(
          this.maps,
          this.resolution,
          this.format,
          this.selected,
          material.id,
        )
      : []
    const selectedBytes = totalBytes(files)

    this.estimate.classList.remove('is-warning')

    if (!this.workspaceReady) {
      this.estimate.textContent =
        'Workspace file writes are unavailable in this Exo version.'
      this.downloadButton.disabled = true
    } else if (files.length === 0) {
      this.estimate.textContent = 'Select at least one available map.'
      this.downloadButton.disabled = true
    } else if (selectedBytes > MAX_SAVE_TOTAL_BYTES) {
      this.estimate.classList.add('is-warning')
      this.estimate.textContent = `Selected maps total ${formatBytes(selectedBytes)}; one download is limited to ${formatBytes(MAX_SAVE_TOTAL_BYTES)}. Choose fewer maps or a smaller resolution.`
      this.downloadButton.disabled = true
    } else {
      this.estimate.textContent = `${files.length} ${files.length === 1 ? 'map' : 'maps'} · ${formatBytes(selectedBytes)} · plus metadata.json`
      this.downloadButton.disabled = this.saving
    }

    this.downloadButton.textContent =
      files.length > 0
        ? `Download ${files.length} ${files.length === 1 ? 'map' : 'maps'} (${formatBytes(selectedBytes)})`
        : 'Download'

    this.selectAllButton.disabled = this.saving || this.maps.length === 0
    this.selectNoneButton.disabled = this.saving || this.selected.size === 0
    this.destination.disabled = this.saving
    this.backButton.disabled = this.saving
  }

  private setSaving(saving: boolean): void {
    this.saving = saving
    this.form.setAttribute('aria-busy', String(saving))
    this.renderFormatOptions()
    this.renderResolutionOptions()
    this.renderMapList()
    this.updateEstimate()
    show(this.cancelButton, saving)
    this.cancelButton.disabled = false
    if (!saving) show(this.progress, false)
  }

  private async submit(): Promise<void> {
    const material = this.current
    if (!material || this.saving || !this.workspaceReady || !this.info || !this.files) return

    const destination = normalizeDestinationRoot(this.destination.value)
    if (!destination.ok) {
      this.setStatus(destination.message, 'error')
      this.destination.focus()
      return
    }

    const files = buildSelectedFiles(
      this.maps,
      this.resolution,
      this.format,
      this.selected,
      material.id,
    )
    if (files.length === 0) {
      this.setStatus('Select at least one map to download.', 'error')
      return
    }

    const controller = new AbortController()
    this.saveController = controller
    this.savedResult = null
    show(this.saveSuccess, false)
    show(this.progress, true)
    this.progressBar.style.width = '0%'
    this.setStatus('Starting download…', 'pending')
    this.setSaving(true)

    try {
      const result = await saveMaterial({
        writer: this.client,
        root: destination.root,
        assetId: material.id,
        info: this.info,
        files: this.files,
        format: this.format,
        resolution: this.resolution,
        maps: files,
        maxFileBytes: this.maxFileBytes,
        maxTotalBytes: MAX_SAVE_TOTAL_BYTES,
        signal: controller.signal,
        pluginVersion: this.pluginVersion,
        onProgress: (progress) => {
          if (this.disposed) return
          const ratio =
            progress.totalFiles > 0
              ? Math.min(1, progress.completedFiles / progress.totalFiles)
              : 0
          this.progressBar.style.width = `${Math.round(ratio * 100)}%`
          this.setStatus(progress.message, 'pending')
        },
      })

      if (this.disposed) return
      this.savedResult = result
      this.progressBar.style.width = '100%'
      this.savedPath.textContent = result.folder
      show(this.saveSuccess, true)
      storeDestination(destination.root)
      this.setStatus(
        `Saved ${files.length} ${files.length === 1 ? 'map' : 'maps'} and metadata.json.`,
        'success',
      )
    } catch (error) {
      if (this.disposed) return
      this.setStatus(describeSaveError(error), 'error')
    } finally {
      this.saveController = null
      this.setSaving(false)
      this.cancelButton.disabled = false
    }
  }

  private async openMetadata(): Promise<void> {
    if (!this.savedResult) return
    try {
      await this.client.openFile(this.savedResult.metadataPath)
    } catch (error) {
      this.setStatus(describeSaveError(error), 'error')
    }
  }

  private setStatus(message: string, tone: 'pending' | 'success' | 'error'): void {
    this.saveStatus.textContent = message
    this.saveStatus.classList.toggle('is-success', tone === 'success')
    this.saveStatus.classList.toggle('is-error', tone === 'error')
  }

  private clearStatus(): void {
    this.setStatus('', 'pending')
  }
}
