import '@exo/plugin-sdk/theme.css'
import './styles.css'
import { connectBrowserPlugin } from '@exo/plugin-sdk/browser'
import { applyTheme } from '@exo/plugin-sdk/theme'
import { fetchMaterials, type MaterialSummary } from './api'
import { MaterialDetail } from './detail'
import { describeMaterialError } from './messages'
import { titleCase } from './material'
import {
  create,
  getElement,
  setText,
  show,
} from './dom'

const PANEL_ID = 'materials'
const PAGE_SIZE = 30
const SEARCH_DELAY_MS = 120

const app = getElement<HTMLElement>('app')
const browser = getElement<HTMLElement>('browser')
const detailScreen = getElement<HTMLElement>('detail')
const searchInput = getElement<HTMLInputElement>('search')
const categorySelect = getElement<HTMLSelectElement>('category')
const sortSelect = getElement<HTMLSelectElement>('sort')
const statusLine = getElement<HTMLElement>('status')
const errorBox = getElement<HTMLElement>('error')
const errorMessage = getElement<HTMLElement>('error-message')
const retryButton = getElement<HTMLButtonElement>('retry')
const refreshButton = getElement<HTMLButtonElement>('refresh')
const results = getElement<HTMLElement>('results')
const grid = getElement<HTMLElement>('grid')
const emptyState = getElement<HTMLElement>('empty')
const emptyMessage = getElement<HTMLElement>('empty-message')
const clearButton = getElement<HTMLButtonElement>('clear')
const moreButton = getElement<HTMLButtonElement>('more')
const bootError = getElement<HTMLElement>('boot-error')
const bootErrorDetail = getElement<HTMLElement>('boot-error-detail')

interface PanelState {
  materials: MaterialSummary[]
  filtered: MaterialSummary[]
  visibleCount: number
  selectedId: string | null
  loading: boolean
  error: string | null
}

const state: PanelState = {
  materials: [],
  filtered: [],
  visibleCount: PAGE_SIZE,
  selectedId: null,
  loading: false,
  error: null,
}

let disposed = false
let loadController: AbortController | null = null
let searchTimer: number | undefined
let detail: MaterialDetail | null = null
const searchText = new Map<string, string>()

async function boot(): Promise<void> {
  const connection = await connectBrowserPlugin()
  if (connection.mode !== 'view') {
    throw new Error('The Poly Haven panel must be mounted as an Exo view.')
  }
  const view = connection.view
  if (view.view.kind !== 'panel' || view.view.id !== PANEL_ID) {
    throw new Error('This page must be mounted as the Poly Haven Materials panel.')
  }

  applyTheme(view.initialization.theme)
  document.title = 'Poly Haven Materials'

  detail = new MaterialDetail({
    client: view,
    pluginVersion: view.initialization.plugin.version,
    onBack: showBrowser,
  })

  view.onDispose(() => {
    disposed = true
    loadController?.abort()
    if (searchTimer !== undefined) window.clearTimeout(searchTimer)
    detail?.dispose()
  })

  view.onError((error) => {
    console.warn('[polyhaven] shell error', error)
  })

  bindEvents()
  app.dataset.phase = 'ready'
  void loadCatalogue()
}

function bindEvents(): void {
  searchInput.addEventListener('keydown', (event) => {
    if (event.key !== 'Enter') return
    event.preventDefault()
    if (searchTimer !== undefined) {
      window.clearTimeout(searchTimer)
      searchTimer = undefined
    }
    applyFilters(true)
  })

  refreshButton.addEventListener('click', () => {
    if (state.loading) return
    void loadCatalogue()
  })

  retryButton.addEventListener('click', () => {
    void loadCatalogue()
  })

  searchInput.addEventListener('input', () => {
    if (searchTimer !== undefined) window.clearTimeout(searchTimer)
    searchTimer = window.setTimeout(() => {
      searchTimer = undefined
      applyFilters(true)
    }, SEARCH_DELAY_MS)
  })

  searchInput.addEventListener('search', () => {
    if (searchTimer !== undefined) {
      window.clearTimeout(searchTimer)
      searchTimer = undefined
    }
    applyFilters(true)
  })

  categorySelect.addEventListener('change', () => {
    applyFilters(true)
  })

  sortSelect.addEventListener('change', () => {
    applyFilters(true)
  })

  clearButton.addEventListener('click', () => {
    searchInput.value = ''
    categorySelect.value = ''
    applyFilters(true)
    searchInput.focus()
  })

  moreButton.addEventListener('click', () => {
    state.visibleCount += PAGE_SIZE
    renderCards(false)
    updateChrome()
  })

  document.addEventListener('keydown', (event) => {
    if (event.key !== 'Escape') return
    if (detailScreen.hidden || !detail || detail.busy) return
    event.preventDefault()
    showBrowser()
  })
}

function showBrowser(): void {
  if (!detail || detail.busy) return
  detail.hide()
  show(detailScreen, false)
  show(browser, true)
  focusSelectedCard()
}

function openDetail(material: MaterialSummary): void {
  if (!detail || detail.busy) return
  state.selectedId = material.id
  markSelectedCard()
  show(browser, false)
  show(detailScreen, true)
  detail.show(material)
}

function focusSelectedCard(): void {
  if (!state.selectedId) return
  const card = grid.querySelector<HTMLElement>(
    `[data-material-id="${CSS.escape(state.selectedId)}"]`,
  )
  card?.focus()
}

function markSelectedCard(): void {
  for (const card of grid.querySelectorAll<HTMLElement>('[data-material-id]')) {
    const selected = card.dataset.materialId === state.selectedId
    card.classList.toggle('is-selected', selected)
    card.setAttribute('aria-current', selected ? 'true' : 'false')
  }
}

async function loadCatalogue(): Promise<void> {
  if (disposed) return
  loadController?.abort()
  const controller = new AbortController()
  loadController = controller

  const hadMaterials = state.materials.length > 0
  state.loading = true
  state.error = null
  show(errorBox, false)
  refreshButton.disabled = true
  app.classList.add('is-loading')
  setText(statusLine, hadMaterials ? 'Refreshing materials…' : 'Loading materials…')

  if (!hadMaterials) {
    renderSkeletons()
    show(emptyState, false)
  }

  try {
    const materials = await fetchMaterials(controller.signal)
    if (disposed || controller.signal.aborted) return

    state.materials = materials
    searchText.clear()
    for (const material of materials) {
      searchText.set(
        material.id,
        [
          material.id,
          material.name,
          material.category,
          ...material.categories,
          ...material.tags,
        ]
          .join(' ')
          .toLowerCase(),
      )
    }
    populateCategories()
    applyFilters(true)
  } catch (error) {
    if (disposed || controller.signal.aborted) return
    state.error = describeMaterialError(error)
    show(errorBox, true)
    setText(errorMessage, state.error)
    setText(statusLine, hadMaterials ? 'Could not refresh materials' : 'Could not load materials')
    if (!hadMaterials) {
      grid.replaceChildren()
      show(emptyState, false)
    }
  } finally {
    if (!disposed && !controller.signal.aborted) {
      state.loading = false
      refreshButton.disabled = false
      app.classList.remove('is-loading')
      updateChrome()
    }
  }
}

function populateCategories(): void {
  const counts = new Map<string, number>()
  for (const material of state.materials) {
    for (const category of material.categories) {
      counts.set(category, (counts.get(category) ?? 0) + 1)
    }
  }

  const selected = categorySelect.value
  const options = [...counts.entries()].sort(
    (a, b) => b[1] - a[1] || a[0].localeCompare(b[0]),
  )

  categorySelect.replaceChildren(new Option('All categories', ''))
  for (const [category] of options) {
    categorySelect.append(new Option(titleCase(category), category))
  }

  if (selected && counts.has(selected)) categorySelect.value = selected
  else categorySelect.value = ''
}

function currentFilters(): { query: string; category: string; sort: string } {
  return {
    query: searchInput.value.trim().toLowerCase(),
    category: categorySelect.value,
    sort: sortSelect.value,
  }
}

function applyFilters(resetPage: boolean): void {
  const filters = currentFilters()
  const filtered = state.materials.filter((material) => {
    if (filters.category && !material.categories.includes(filters.category)) return false
    if (!filters.query) return true
    return (searchText.get(material.id) ?? material.name.toLowerCase()).includes(filters.query)
  })

  filtered.sort((a, b) => {
    if (filters.sort === 'newest') return b.datePublished - a.datePublished || a.name.localeCompare(b.name)
    if (filters.sort === 'name') return a.name.localeCompare(b.name)
    return b.downloadCount - a.downloadCount || a.name.localeCompare(b.name)
  })

  state.filtered = filtered
  if (resetPage) {
    state.visibleCount = PAGE_SIZE
    results.scrollTop = 0
  }
  if (
    state.selectedId &&
    !filtered.some((material) => material.id === state.selectedId)
  ) {
    state.selectedId = null
  }

  renderCards(true)
  updateChrome()
}

function updateChrome(): void {
  if (state.loading) {
    if (state.materials.length > 0) {
      setText(statusLine, 'Refreshing materials…')
    }
    return
  }

  if (state.error && state.materials.length === 0) return

  const total = state.filtered.length
  const shown = Math.min(state.visibleCount, total)
  setText(
    statusLine,
    total === 0
      ? '0 materials'
      : `Showing ${shown.toLocaleString()} of ${total.toLocaleString()} materials`,
  )

  const isEmpty = total === 0
  show(emptyState, isEmpty)
  if (isEmpty) {
    const filters = currentFilters()
    setText(
      emptyMessage,
      filters.query || filters.category
        ? 'No materials match this search. Try a different term or category.'
        : 'The Poly Haven catalogue is empty.',
    )
    const canClear = filters.query.length > 0 || filters.category.length > 0
    show(clearButton, canClear)
  }

  show(moreButton, total > shown)
  if (total > shown) {
    setText(moreButton, `Load more (${(total - shown).toLocaleString()} remaining)`)
  }
}

function renderSkeletons(count = 8): void {
  grid.replaceChildren()
  for (let index = 0; index < count; index += 1) {
    const card = create('div', 'card is-skeleton')
    const thumb = create('span', 'card-thumb')
    const body = create('span', 'card-body')
    body.append(create('span', 'card-name'), create('span', 'card-category'))
    card.append(thumb, body)
    grid.append(card)
  }
}

function renderCards(clear: boolean): void {
  if (clear) grid.replaceChildren()
  const start = clear ? 0 : grid.querySelectorAll('[data-material-id]').length
  const end = Math.min(state.visibleCount, state.filtered.length)
  if (start >= end) return

  const fragment = document.createDocumentFragment()
  for (let index = start; index < end; index += 1) {
    const material = state.filtered[index]
    if (material) fragment.append(createCard(material))
  }
  grid.append(fragment)
  markSelectedCard()
}

function createCard(material: MaterialSummary): HTMLElement {
  const card = create('button', 'card')
  card.type = 'button'
  card.dataset.materialId = material.id
  card.setAttribute('aria-label', `Choose ${material.name} (${material.id})`)
  card.title = material.description || `${material.name} — ${material.id}`
  card.addEventListener('click', () => openDetail(material))

  const thumb = create('span', 'card-thumb')
  if (material.thumbnailUrl) {
    const image = create('img')
    image.alt = ''
    image.loading = 'lazy'
    image.decoding = 'async'
    image.referrerPolicy = 'no-referrer'
    image.addEventListener('load', () => image.classList.add('is-loaded'), { once: true })
    image.addEventListener(
      'error',
      () => {
        image.remove()
        if (!thumb.querySelector('.thumb-fallback')) {
          const fallback = create('span', 'thumb-fallback')
          fallback.textContent = 'No image'
          thumb.append(fallback)
        }
      },
      { once: true },
    )
    image.src = material.thumbnailUrl
    thumb.append(image)
  } else {
    const fallback = create('span', 'thumb-fallback')
    fallback.textContent = 'No image'
    thumb.append(fallback)
  }

  const body = create('span', 'card-body')
  const name = create('span', 'card-name')
  name.textContent = material.name
  name.title = material.name
  const category = create('span', 'card-category')
  category.textContent = titleCase(material.category)
  category.title = material.categories.map(titleCase).join(' · ')
  body.append(name, category)

  card.append(thumb, body)
  return card
}

boot().catch((error) => {
  console.error('[polyhaven] panel failed to start', error)
  show(app, false)
  show(bootError, true)
  bootErrorDetail.textContent = String(error)
})
