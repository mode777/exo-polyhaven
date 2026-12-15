import { afterEach, describe, expect, it, vi } from 'vitest'
import type { WorkspaceFileWriteOptions, WorkspaceFileWriteResult } from '@exo/plugin-sdk'
import {
  buildSelectedFiles,
  textureMaps,
} from './material'
import { SaveError, downloadBytes, saveMaterial, type WorkspaceWriter } from './saver'

const textureFiles = {
  Diffuse: {
    '1k': {
      jpg: {
        size: 4,
        url: 'https://dl.polyhaven.org/file/ph-assets/Textures/jpg/1k/rocky_terrain_02/rocky_terrain_02_diff_1k.jpg',
        md5: 'a'.repeat(32),
      },
    },
  },
  arm: {
    '1k': {
      jpg: {
        size: 4,
        url: 'https://dl.polyhaven.org/file/ph-assets/Textures/jpg/1k/rocky_terrain_02/rocky_terrain_02_arm_1k.jpg',
      },
    },
  },
  blend: {
    '1k': {
      blend: {
        size: 8,
        url: 'https://dl.polyhaven.org/file/ph-assets/Textures/blend/1k/rocky_terrain_02/rocky_terrain_02_1k.blend',
      },
    },
  },
}

function fsError(code: string): Error & { code: string } {
  return Object.assign(new Error(code), { code })
}

class MemoryWriter implements WorkspaceWriter {
  readonly files = new Map<string, Uint8Array | string>()
  readonly dirs = new Set<string>(['/'])

  async exists(path: string): Promise<boolean> {
    return this.files.has(path) || this.dirs.has(path)
  }

  async mkdir(
    path: string,
    options: { recursive?: boolean } = {},
  ): Promise<{ path: string }> {
    if (this.dirs.has(path)) throw fsError('already-exists')
    if (this.files.has(path)) throw fsError('not-a-directory')

    const segments = path.split('/').filter(Boolean)
    let current = ''
    for (let index = 0; index < segments.length; index += 1) {
      current += `/${segments[index]}`
      if (this.files.has(current)) throw fsError('not-a-directory')
      if (this.dirs.has(current)) continue
      if (index < segments.length - 1 && !options.recursive) throw fsError('not-found')
      this.dirs.add(current)
    }
    return { path }
  }

  async writeFile(
    path: string,
    content: string | ArrayBuffer | ArrayBufferView,
    options: WorkspaceFileWriteOptions = {},
  ): Promise<WorkspaceFileWriteResult> {
    if (this.files.has(path) || this.dirs.has(path)) {
      if (options.replace === false) throw fsError('already-exists')
      if (this.dirs.has(path)) throw fsError('not-a-file')
    } else if (options.create === false) {
      throw fsError('not-found')
    }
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
    if (path === '/') throw fsError('permission-denied')
    if (!this.dirs.has(path)) throw fsError('not-found')
    const prefix = `${path}/`
    if ([...this.files.keys()].some((file) => file.startsWith(prefix))) {
      throw fsError('not-empty')
    }
    this.dirs.delete(path)
    return { path }
  }
}

function optionSets() {
  const maps = textureMaps(textureFiles)
  const selected = buildSelectedFiles(
    maps,
    '1k',
    'jpg',
    new Set(['Diffuse', 'arm']),
    'rocky_terrain_02',
  )
  return { maps, selected }
}

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('saveMaterial', () => {
  it('creates a new folder with maps and metadata.json', async () => {
    const writer = new MemoryWriter()
    const { selected } = optionSets()
    const fetchBytes = vi.fn(async () => new Uint8Array([1, 2, 3, 4]).buffer)

    const result = await saveMaterial({
      writer,
      root: 'PolyHaven',
      assetId: 'rocky_terrain_02',
      info: { name: 'Rocky Terrain 02' },
      files: textureFiles,
      format: 'jpg',
      resolution: '1k',
      maps: selected,
      signal: new AbortController().signal,
      fetchBytes,
      now: () => new Date('2026-12-15T00:00:00.000Z'),
      pluginVersion: '0.1.0',
    })

    expect(fetchBytes).toHaveBeenCalledTimes(2)
    expect(result.folder).toBe('/PolyHaven/rocky_terrain_02')
    expect(result.metadataPath).toBe('/PolyHaven/rocky_terrain_02/metadata.json')
    expect(result.files.map((file) => file.path)).toEqual([
      '/PolyHaven/rocky_terrain_02/rocky_terrain_02_diff_1k.jpg',
      '/PolyHaven/rocky_terrain_02/rocky_terrain_02_arm_1k.jpg',
    ])
    expect(result.totalBytes).toBe(8)
    expect(writer.files.has('/PolyHaven/rocky_terrain_02/metadata.json')).toBe(true)

    const metadata = JSON.parse(
      writer.files.get('/PolyHaven/rocky_terrain_02/metadata.json') as string,
    ) as Record<string, unknown>
    expect(metadata.asset).toEqual({ name: 'Rocky Terrain 02' })
    expect(metadata.savedAt).toBe('2026-12-15T00:00:00.000Z')
    const selection = metadata.selection as { maps: Array<{ key: string; file: string }> }
    expect(selection.maps.map((entry) => entry.key)).toEqual(['Diffuse', 'arm'])
  })

  it('always allocates a fresh numbered folder', async () => {
    const writer = new MemoryWriter()
    const { selected } = optionSets()
    await writer.mkdir('/PolyHaven/rocky_terrain_02', { recursive: true })

    const result = await saveMaterial({
      writer,
      root: 'PolyHaven',
      assetId: 'rocky_terrain_02',
      info: {},
      files: textureFiles,
      format: 'jpg',
      resolution: '1k',
      maps: selected,
      signal: new AbortController().signal,
      fetchBytes: async () => new Uint8Array([1]).buffer,
    })

    expect(result.folder).toBe('/PolyHaven/rocky_terrain_02-2')
  })

  it('rolls the new folder back when a map download fails', async () => {
    const writer = new MemoryWriter()
    const { selected } = optionSets()
    let call = 0

    await expect(
      saveMaterial({
        writer,
        root: 'PolyHaven',
        assetId: 'rocky_terrain_02',
        info: {},
        files: textureFiles,
        format: 'jpg',
        resolution: '1k',
        maps: selected,
        signal: new AbortController().signal,
        fetchBytes: async () => {
          call += 1
          if (call === 2) throw new SaveError('network down', { code: 'network' })
          return new Uint8Array([1]).buffer
        },
      }),
    ).rejects.toMatchObject({ code: 'network', rolledBack: true })

    expect(writer.dirs.has('/PolyHaven/rocky_terrain_02')).toBe(false)
    expect(writer.files.size).toBe(0)
  })

  it('rejects an oversized map before creating a folder', async () => {
    const writer = new MemoryWriter()
    const { selected } = optionSets()
    const oversized = selected.map((map) => ({ ...map, size: 9 * 1024 * 1024 }))

    await expect(
      saveMaterial({
        writer,
        root: 'PolyHaven',
        assetId: 'rocky_terrain_02',
        info: {},
        files: textureFiles,
        format: 'jpg',
        resolution: '1k',
        maps: oversized,
        signal: new AbortController().signal,
        fetchBytes: async () => new Uint8Array([1]).buffer,
      }),
    ).rejects.toMatchObject({ code: 'too-large' })

    expect(writer.dirs.has('/PolyHaven/rocky_terrain_02')).toBe(false)
  })
})

describe('downloadBytes', () => {
  it('rejects a declared size above the workspace limit before reading the body', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response(new Uint8Array([1]), {
        status: 200,
        headers: { 'content-length': '100' },
      })),
    )

    await expect(
      downloadBytes('https://example.com/a.jpg', new AbortController().signal, 10),
    ).rejects.toMatchObject({ code: 'too-large' })
  })

  it('rejects an undeclared body above the workspace limit', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response(new Uint8Array(20), { status: 200 })),
    )

    await expect(
      downloadBytes('https://example.com/a.jpg', new AbortController().signal, 10),
    ).rejects.toMatchObject({ code: 'too-large' })
  })

  it('returns the response bytes', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response(new Uint8Array([4, 5, 6]), { status: 200 })),
    )

    const bytes = await downloadBytes(
      'https://example.com/a.jpg',
      new AbortController().signal,
      10,
    )
    expect([...new Uint8Array(bytes)]).toEqual([4, 5, 6])
  })
})
