// @vitest-environment jsdom
import { readFileSync } from 'node:fs'
import { describe, expect, it, vi } from 'vitest'

const state = vi.hoisted(() => {
  const files = new Map<string, Uint8Array | string>()
  const dirs = new Set<string>(['/'])
  const opened: string[] = []
  const listeners: Array<(reason: string) => void> = []

  const client = {
    initialization: {
      theme: 'dark',
      permissions: ['workspace:read', 'workspace:files'],
      locale: 'en',
      plugin: { id: 'com.mode777.polyhaven', version: '0.1.0' },
    },
    capabilities: { workspaceFiles: true },
    limits: { maxFileSize: 8 * 1024 * 1024, maxRequestBytes: 16 * 1024 * 1024 },
    view: { kind: 'panel', id: 'materials', title: 'Poly Haven', instanceId: 'panel-1' },
    onDispose(listener: (reason: string) => void) {
      listeners.push(listener)
      return () => undefined
    },
    onError() {
      return () => undefined
    },
    async exists(path: string) {
      return files.has(path) || dirs.has(path)
    },
    async mkdir(path: string) {
      const segments = path.split('/').filter(Boolean)
      let current = ''
      for (const segment of segments) {
        current += `/${segment}`
        dirs.add(current)
      }
      return { path }
    },
    async writeFile(path: string, content: string | ArrayBuffer | ArrayBufferView) {
      if (typeof content === 'string') files.set(path, content)
      else if (content instanceof ArrayBuffer) files.set(path, new Uint8Array(content.slice(0)))
      else
        files.set(
          path,
          new Uint8Array(content.buffer, content.byteOffset, content.byteLength).slice(),
        )
      return { path, version: 'v1' }
    },
    async deleteFile(path: string) {
      files.delete(path)
      return { path }
    },
    async deleteDirectory(path: string) {
      dirs.delete(path)
      return { path }
    },
    async openFile(path: string) {
      opened.push(path)
      return { ok: true }
    },
  }

  return {
    client,
    files,
    dirs,
    opened,
    dispose: (reason = 'closed') => {
      for (const listener of listeners) listener(reason)
    },
  }
})

vi.mock('@exo/plugin-sdk/browser', () => ({
  connectBrowserPlugin: async () => ({ mode: 'view', view: state.client }),
}))

const textureFiles = {
  Diffuse: {
    '1k': {
      jpg: {
        size: 843188,
        url: 'https://dl.polyhaven.org/file/ph-assets/Textures/jpg/1k/mat_0/mat_0_diff_1k.jpg',
      },
    },
  },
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

function catalogue(): Record<string, unknown> {
  const entries: Record<string, unknown> = {}
  for (let index = 0; index < 40; index += 1) {
    entries[`mat_${index}`] = {
      name: `Material ${index}`,
      categories: index % 2 === 0 ? ['wood'] : ['stone'],
      tags: ['sample'],
      description: `Sample material ${index}`,
      authors: { Author: 'All' },
      dimensions: [1000, 1000],
      max_resolution: [2048, 2048],
      download_count: 1000 - index,
      date_published: 1700000000 + index,
      thumbnail_url: `https://cdn.polyhaven.com/asset_img/thumbs/mat_${index}.png`,
    }
  }
  return entries
}

describe('Poly Haven panel', () => {
  it('lists, filters, pages, opens the detail subpage and returns on Escape', async () => {
    installMarkup()
    window.localStorage.clear()
    state.files.clear()
    state.dirs.clear()
    state.dirs.add('/')

    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input)
        if (url.includes('/assets?t=textures')) return jsonResponse(catalogue())
        if (url.includes('/info/mat_7')) {
          return jsonResponse({ name: 'Material 7', authors: { Author: 'All' } })
        }
        if (url.includes('/files/mat_7')) return jsonResponse(textureFiles)
        throw new Error(`Unexpected fetch ${url}`)
      }),
    )

    await import('./materials')

    await vi.waitFor(() => {
      expect(document.querySelectorAll('.card[data-material-id]').length).toBe(30)
    })
    expect(document.getElementById('status')?.textContent).toBe('Showing 30 of 40 materials')
    expect(document.documentElement.dataset.theme).toBe('dark')
    expect(document.querySelector('form')).toBeNull()

    const more = document.getElementById('more') as HTMLButtonElement
    expect(more.hidden).toBe(false)
    more.click()
    expect(document.querySelectorAll('.card[data-material-id]').length).toBe(40)
    expect(document.getElementById('status')?.textContent).toBe('Showing 40 of 40 materials')

    const category = document.getElementById('category') as HTMLSelectElement
    category.value = 'wood'
    category.dispatchEvent(new Event('change', { bubbles: true }))
    expect(document.querySelectorAll('.card[data-material-id]').length).toBe(20)
    expect(document.getElementById('status')?.textContent).toBe('Showing 20 of 20 materials')

    category.value = ''
    category.dispatchEvent(new Event('change', { bubbles: true }))
    const search = document.getElementById('search') as HTMLInputElement
    search.value = 'Material 7'
    search.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }))
    expect(document.querySelectorAll('.card[data-material-id]').length).toBe(1)

    ;(document.querySelector('.card[data-material-id="mat_7"]') as HTMLButtonElement).click()
    expect(document.getElementById('browser')?.hidden).toBe(true)
    expect(document.getElementById('detail')?.hidden).toBe(false)

    await vi.waitFor(() => {
      expect(document.getElementById('detail-body')?.hidden).toBe(false)
    })
    expect(document.getElementById('detail-title')?.textContent).toBe('Material 7')

    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
    expect(document.getElementById('detail')?.hidden).toBe(true)
    expect(document.getElementById('browser')?.hidden).toBe(false)

    state.dispose('workspace-switch')
  })
})
