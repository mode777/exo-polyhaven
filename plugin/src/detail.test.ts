// @vitest-environment jsdom
import { readFileSync } from 'node:fs'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { ViewClient, WorkspaceFileWriteOptions, WorkspaceFileWriteResult } from '@exo/plugin-sdk'
import { parseMaterialSummary } from './api'
import { MaterialDetail } from './detail'

const textureFiles = {
  Diffuse: {
    '1k': {
      jpg: {
        size: 843188,
        url: 'https://dl.polyhaven.org/file/ph-assets/Textures/jpg/1k/rocky_terrain_02/rocky_terrain_02_diff_1k.jpg',
        md5: 'a'.repeat(32),
      },
    },
    '2k': {
      jpg: {
        size: 3232826,
        url: 'https://dl.polyhaven.org/file/ph-assets/Textures/jpg/2k/rocky_terrain_02/rocky_terrain_02_diff_2k.jpg',
      },
    },
  },
  nor_gl: {
    '1k': {
      jpg: {
        size: 993692,
        url: 'https://dl.polyhaven.org/file/ph-assets/Textures/jpg/1k/rocky_terrain_02/rocky_terrain_02_nor_gl_1k.jpg',
      },
      png: {
        size: 6430863,
        url: 'https://dl.polyhaven.org/file/ph-assets/Textures/png/1k/rocky_terrain_02/rocky_terrain_02_nor_gl_1k.png',
      },
    },
  },
  arm: {
    '1k': {
      jpg: {
        size: 524868,
        url: 'https://dl.polyhaven.org/file/ph-assets/Textures/jpg/1k/rocky_terrain_02/rocky_terrain_02_arm_1k.jpg',
      },
    },
  },
  blend: {
    '1k': {
      blend: {
        size: 217150,
        url: 'https://dl.polyhaven.org/file/ph-assets/Textures/blend/1k/rocky_terrain_02/rocky_terrain_02_1k.blend',
      },
    },
  },
}

const infoPayload = {
  name: 'Rocky Terrain 02',
  category: 'Ground & Terrain/Rocky Ground/Rocky Landscape',
  authors: { 'Amal Kumar': 'All' },
  tags: ['rocky', 'terrain'],
  date_published: 1726704000,
  download_count: 301571,
  dimensions: [90000, 90000],
  max_resolution: [8192, 8192],
}

function fsError(code: string): Error & { code: string } {
  return Object.assign(new Error(code), { code })
}

class FakeClient {
  readonly files = new Map<string, Uint8Array | string>()
  readonly dirs = new Set<string>(['/'])
  readonly capabilities = { workspaceFiles: true }
  readonly initialization = {
    permissions: ['workspace:read', 'workspace:files'],
    locale: 'en',
    plugin: { version: '0.1.0' },
  }
  readonly limits = { maxFileSize: 8 * 1024 * 1024, maxRequestBytes: 16 * 1024 * 1024 }
  readonly opened: string[] = []

  async exists(path: string): Promise<boolean> {
    return this.files.has(path) || this.dirs.has(path)
  }

  async mkdir(path: string): Promise<{ path: string }> {
    if (this.dirs.has(path)) throw fsError('already-exists')
    const segments = path.split('/').filter(Boolean)
    let current = ''
    for (const segment of segments) {
      current += `/${segment}`
      if (!this.dirs.has(current)) this.dirs.add(current)
    }
    return { path }
  }

  async writeFile(
    path: string,
    content: string | ArrayBuffer | ArrayBufferView,
    options: WorkspaceFileWriteOptions = {},
  ): Promise<WorkspaceFileWriteResult> {
    if (this.files.has(path) && options.replace === false) throw fsError('already-exists')
    let stored: Uint8Array | string
    if (typeof content === 'string') stored = content
    else if (content instanceof ArrayBuffer) stored = new Uint8Array(content.slice(0))
    else stored = new Uint8Array(content.buffer, content.byteOffset, content.byteLength).slice()
    this.files.set(path, stored)
    return { path, version: 'v1' }
  }

  async deleteFile(path: string): Promise<{ path: string }> {
    if (!this.files.delete(path)) throw fsError('not-found')
    return { path }
  }

  async deleteDirectory(path: string): Promise<{ path: string }> {
    if (!this.dirs.has(path)) throw fsError('not-found')
    if ([...this.files.keys()].some((file) => file.startsWith(`${path}/`))) {
      throw fsError('not-empty')
    }
    this.dirs.delete(path)
    return { path }
  }

  async openFile(path: string): Promise<{ ok: true }> {
    this.opened.push(path)
    return { ok: true }
  }
}

function jsonResponse(value: unknown): Response {
  return new Response(JSON.stringify(value), {
    status: 200,
    headers: { 'content-type': 'application/json' },
  })
}

function installMarkup(): void {
  const html = readFileSync('materials.html', 'utf8')
  const match = /<body[^>]*>([\s\S]*?)<\/body>/i.exec(html)
  if (!match) throw new Error('materials.html has no body')
  document.body.innerHTML = match[1].replace(/<script[\s\S]*?<\/script>/gi, '')
}

async function flushUi(): Promise<void> {
  await Promise.resolve()
  await new Promise((resolve) => setTimeout(resolve, 0))
}

beforeEach(() => {
  installMarkup()
  window.localStorage.clear()
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input)
      if (url.includes('/info/rocky_terrain_02')) return jsonResponse(infoPayload)
      if (url.includes('/files/rocky_terrain_02')) return jsonResponse(textureFiles)
      if (url.startsWith('https://dl.polyhaven.org/')) {
        return new Response(new Uint8Array([1, 2, 3, 4]), { status: 200 })
      }
      throw new Error(`Unexpected fetch ${url}`)
    }),
  )
})

afterEach(() => {
  vi.unstubAllGlobals()
  document.body.innerHTML = ''
})

describe('material detail panel', () => {
  it('loads a material, renders options and saves a fresh folder', async () => {
    const client = new FakeClient()
    const onBack = vi.fn()
    const detail = new MaterialDetail({
      client: client as unknown as ViewClient,
      pluginVersion: '0.1.0',
      onBack,
    })

    const summary = parseMaterialSummary('rocky_terrain_02', infoPayload)
    expect(summary).not.toBeNull()
    detail.show(summary!)

    await vi.waitFor(() => {
      expect(document.getElementById('detail-body')?.hidden).toBe(false)
    })

    expect(document.getElementById('detail-title')?.textContent).toBe('Rocky Terrain 02')
    const formatInputs = [...document.querySelectorAll<HTMLInputElement>('#format-options input')]
    expect(formatInputs.map((input) => input.value)).toEqual(['jpg', 'png'])
    expect(formatInputs.find((input) => input.checked)?.value).toBe('jpg')
    const resolutionInputs = [
      ...document.querySelectorAll<HTMLInputElement>('#resolution-options input'),
    ]
    expect(resolutionInputs.map((input) => input.value)).toEqual(['1k', '2k'])
    expect(resolutionInputs.find((input) => input.checked)?.value).toBe('1k')

    const mapInputs = () => [
      ...document.querySelectorAll<HTMLInputElement>('#map-list input[type="checkbox"]'),
    ]
    expect(mapInputs().map((input) => input.value)).toEqual(['Diffuse', 'nor_gl', 'arm'])
    expect(mapInputs().map((input) => input.checked)).toEqual([true, true, true])

    const download = document.getElementById('download') as HTMLButtonElement
    const estimate = document.getElementById('estimate') as HTMLElement
    expect(estimate.textContent).toContain('3 maps')

    document.getElementById('select-none')?.click()
    expect(mapInputs().every((input) => !input.checked)).toBe(true)
    expect(download.disabled).toBe(true)

    document.getElementById('select-all')?.click()
    expect(mapInputs().every((input) => input.checked)).toBe(true)
    expect(download.disabled).toBe(false)

    const destination = document.getElementById('destination') as HTMLInputElement
    const status = document.getElementById('save-status') as HTMLElement
    destination.value = '../escape'
    document
      .getElementById('download-form')
      ?.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }))
    await flushUi()
    expect(status.classList.contains('is-error')).toBe(true)
    expect(client.dirs.has('/PolyHaven/rocky_terrain_02')).toBe(false)

    destination.value = 'PolyHaven'
    document
      .getElementById('download-form')
      ?.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }))

    await vi.waitFor(() => {
      expect(document.getElementById('save-success')?.hidden).toBe(false)
    })

    expect(client.dirs.has('/PolyHaven/rocky_terrain_02')).toBe(true)
    expect([...client.files.keys()].sort()).toEqual([
      '/PolyHaven/rocky_terrain_02/metadata.json',
      '/PolyHaven/rocky_terrain_02/rocky_terrain_02_arm_1k.jpg',
      '/PolyHaven/rocky_terrain_02/rocky_terrain_02_diff_1k.jpg',
      '/PolyHaven/rocky_terrain_02/rocky_terrain_02_nor_gl_1k.jpg',
    ])
    expect(document.getElementById('saved-path')?.textContent).toBe(
      '/PolyHaven/rocky_terrain_02',
    )
    expect(status.textContent).toContain('Saved 3 maps')

    document.getElementById('open-metadata')?.click()
    await vi.waitFor(() => {
      expect(client.opened).toEqual(['/PolyHaven/rocky_terrain_02/metadata.json'])
    })

    // A second download must create a numbered folder instead of overwriting.
    document
      .getElementById('download-form')
      ?.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }))
    await vi.waitFor(() => {
      expect(document.getElementById('saved-path')?.textContent).toBe(
        '/PolyHaven/rocky_terrain_02-2',
      )
    })
    expect(client.dirs.has('/PolyHaven/rocky_terrain_02-2')).toBe(true)

    detail.dispose()
  })
})
