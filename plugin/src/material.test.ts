import { describe, expect, it } from 'vitest'
import { parseAssetFile, parseMaterialSummary, summarizeMaterials } from './api'
import {
  buildMetadata,
  buildSelectedFiles,
  defaultFormat,
  defaultResolution,
  defaultSelectedMaps,
  fileFor,
  folderCandidate,
  formatOptions,
  metadataText,
  normalizeDestinationRoot,
  pruneSelectedMaps,
  resolutionOptions,
  sanitizeFileName,
  textureMaps,
  totalBytes,
  type TextureMap,
} from './material'

const file = (name: string, size = 1000, md5 = 'a'.repeat(32)) => ({
  size,
  url: `https://dl.polyhaven.org/file/ph-assets/Textures/jpg/1k/rocky_terrain_02/${name}`,
  md5,
})

const files = {
  Diffuse: {
    '1k': { jpg: file('rocky_terrain_02_diff_1k.jpg', 843188) },
    '2k': { jpg: file('rocky_terrain_02_diff_2k.jpg', 3232826) },
  },
  nor_gl: {
    '1k': {
      jpg: file('rocky_terrain_02_nor_gl_1k.jpg', 993692),
      png: file('rocky_terrain_02_nor_gl_1k.png', 6430863),
    },
    '2k': { jpg: file('rocky_terrain_02_nor_gl_2k.jpg', 16199281) },
  },
  arm: {
    '1k': { jpg: file('rocky_terrain_02_arm_1k.jpg', 524868) },
  },
  blend: {
    '1k': {
      blend: {
        size: 217150,
        url: 'https://dl.polyhaven.org/file/ph-assets/Textures/blend/1k/rocky_terrain_02/rocky_terrain_02_1k.blend',
      },
    },
  },
  gltf: {
    '1k': {
      gltf: {
        include: {
          'textures/rocky_terrain_02_diff_1k.jpg': file('rocky_terrain_02_diff_1k.jpg', 843188),
        },
      },
    },
  },
}

describe('texture map catalogue', () => {
  it('keeps image maps and drops model packages', () => {
    const maps = textureMaps(files)
    expect(maps.map((map) => map.key)).toEqual(['Diffuse', 'nor_gl', 'arm'])
    expect(maps[0]?.label).toBe('Diffuse / base colour')
    expect(maps[1]?.label).toBe('Normal (OpenGL)')
  })

  it('derives ordered format and resolution options', () => {
    const maps = textureMaps(files)
    expect(formatOptions(maps)).toEqual(['jpg', 'png'])
    expect(resolutionOptions(maps)).toEqual(['1k', '2k'])
    expect(defaultFormat(maps)).toBe('jpg')
    expect(defaultResolution(maps)).toBe('1k')
  })

  it('finds one file and reports missing combinations', () => {
    const maps = textureMaps(files)
    const arm = maps.find((map) => map.key === 'arm') as TextureMap
    expect(fileFor(arm, '1k', 'jpg')?.size).toBe(524868)
    expect(fileFor(arm, '2k', 'jpg')).toBeNull()
    expect(fileFor(arm, '1k', 'png')).toBeNull()
  })

  it('selects only maps under the write limit and prunes stale choices', () => {
    const maps = textureMaps(files)
    const selected = defaultSelectedMaps(maps, '1k', 'jpg', 900_000)
    expect([...selected].sort()).toEqual(['Diffuse', 'arm'])

    const pruned = pruneSelectedMaps(new Set(['Diffuse', 'nor_gl']), maps, '2k', 'jpg', 20_000_000)
    expect([...pruned]).toEqual(['Diffuse', 'nor_gl'])

    const reset = pruneSelectedMaps(new Set(['arm']), maps, '2k', 'jpg', 20_000_000)
    expect([...reset]).toEqual(['Diffuse', 'nor_gl'])

    expect(pruneSelectedMaps(new Set(), maps, '2k', 'jpg', 20_000_000).size).toBe(0)

    const standard = defaultSelectedMaps(maps, '1k', 'jpg', 20_000_000)
    expect([...standard]).toEqual(['Diffuse', 'nor_gl', 'arm'])
  })
})

describe('file names and destinations', () => {
  it('uses the Poly Haven file name and de-duplicates collisions', () => {
    expect(
      sanitizeFileName(
        'https://dl.polyhaven.org/file/ph-assets/Textures/jpg/1k/x/rocky terrain.jpg',
        'jpg',
        'fallback',
      ),
    ).toBe('rocky_terrain.jpg')
    expect(
      sanitizeFileName('https://dl.polyhaven.org/file/ph-assets/Textures/jpg/1k/x/odd', 'png', 'fallback'),
    ).toBe('odd.png')
  })

  it('builds selected files with a stable order and unique names', () => {
    const maps = textureMaps(files)
    const selected = buildSelectedFiles(maps, '1k', 'jpg', new Set(['Diffuse', 'nor_gl', 'arm']), 'rocky_terrain_02')
    expect(selected.map((entry) => entry.fileName)).toEqual([
      'rocky_terrain_02_diff_1k.jpg',
      'rocky_terrain_02_nor_gl_1k.jpg',
      'rocky_terrain_02_arm_1k.jpg',
    ])
    expect(totalBytes(selected)).toBe(843188 + 993692 + 524868)
    expect(selected[0]?.md5).toBe('a'.repeat(32))
  })

  it('accepts nested roots and rejects reserved or unsafe paths', () => {
    expect(normalizeDestinationRoot('PolyHaven')).toEqual({ ok: true, root: 'PolyHaven' })
    expect(normalizeDestinationRoot('/PolyHaven/Textures/')).toEqual({
      ok: true,
      root: 'PolyHaven/Textures',
    })
    expect(normalizeDestinationRoot('')).toMatchObject({ ok: false })
    expect(normalizeDestinationRoot('..')).toMatchObject({ ok: false })
    expect(normalizeDestinationRoot('a/../b')).toMatchObject({ ok: false })
    expect(normalizeDestinationRoot('.exo/cache')).toMatchObject({ ok: false })
    expect(normalizeDestinationRoot('exo.json')).toMatchObject({ ok: false })
    expect(normalizeDestinationRoot('C:/textures')).toMatchObject({ ok: false })
    expect(normalizeDestinationRoot('a\\b')).toMatchObject({ ok: false })
  })

  it('allocates numbered folders after the first save', () => {
    expect(folderCandidate('PolyHaven', 'rocky_terrain_02', 0)).toBe(
      '/PolyHaven/rocky_terrain_02',
    )
    expect(folderCandidate('PolyHaven', 'rocky_terrain_02', 1)).toBe(
      '/PolyHaven/rocky_terrain_02-2',
    )
  })
})

describe('metadata document', () => {
  it('keeps the API payloads and describes the selected files', () => {
    const maps = textureMaps(files)
    const selected = buildSelectedFiles(maps, '1k', 'jpg', new Set(['Diffuse', 'arm']), 'rocky_terrain_02')
    const metadata = buildMetadata({
      assetId: 'rocky_terrain_02',
      info: { name: 'Rocky Terrain 02', category: 'Ground & Terrain' },
      files,
      format: 'jpg',
      resolution: '1k',
      folder: '/PolyHaven/rocky_terrain_02',
      maps: selected,
      savedAt: new Date('2026-12-15T00:00:00.000Z'),
      pluginVersion: '0.1.0',
    })

    expect(metadata.schemaVersion).toBe(1)
    expect(metadata.savedAt).toBe('2026-12-15T00:00:00.000Z')
    expect(metadata.asset).toEqual({ name: 'Rocky Terrain 02', category: 'Ground & Terrain' })
    expect(metadata.files).toBe(files)
    expect(metadata.selection).toMatchObject({
      format: 'jpg',
      resolution: '1k',
      folder: '/PolyHaven/rocky_terrain_02',
    })
    const selection = metadata.selection as { maps: Array<{ file: string; key: string }> }
    expect(selection.maps.map((entry) => entry.key)).toEqual(['Diffuse', 'arm'])
    expect(selection.maps[0]?.file).toBe('rocky_terrain_02_diff_1k.jpg')
    expect(metadataText(metadata).endsWith('\n')).toBe(true)
  })
})

describe('catalogue parsing', () => {
  it('normalises a usable catalogue row', () => {
    const summary = parseMaterialSummary('rocky_terrain_02', {
      name: 'Rocky Terrain 02',
      categories: ['outdoor', 'terrain'],
      tags: ['rocky', 4, 'grass'],
      authors: { 'Amal Kumar': 'All' },
      description: 'Grassy ground',
      dimensions: [90000, 90000],
      max_resolution: [8192, 8192],
      download_count: 301571,
      date_published: 1726704000,
      thumbnail_url: 'https://cdn.polyhaven.com/asset_img/thumbs/rocky_terrain_02.png',
    })
    expect(summary).toMatchObject({
      id: 'rocky_terrain_02',
      name: 'Rocky Terrain 02',
      category: 'outdoor',
      categories: ['outdoor', 'terrain'],
      tags: ['rocky', 'grass'],
      authors: { 'Amal Kumar': 'All' },
      dimensions: [90000, 90000],
      maxResolution: [8192, 8192],
      downloadCount: 301571,
    })
  })

  it('skips invalid rows and rejects an unusable payload', () => {
    expect(parseMaterialSummary('../evil', { name: 'Nope' })).toBeNull()
    expect(
      summarizeMaterials({
        valid: { name: 'Valid', categories: ['wood'] },
        invalid: 'nope',
      }),
    ).toHaveLength(1)
    expect(() => summarizeMaterials({ invalid: 'nope' })).toThrow()
    expect(() => summarizeMaterials([])).toThrow()
  })

  it('validates file descriptors', () => {
    expect(parseAssetFile({ size: 5, url: 'https://example.com/a.jpg' })).toEqual({
      size: 5,
      url: 'https://example.com/a.jpg',
    })
    expect(parseAssetFile({ size: -1, url: 'https://example.com/a.jpg' })).toBeNull()
    expect(parseAssetFile({ size: 1, url: 'http://example.com/a.jpg' })).toBeNull()
    expect(parseAssetFile({ size: 1, url: 'https://example.com/a.jpg', md5: 'not-md5' })).toEqual({
      size: 1,
      url: 'https://example.com/a.jpg',
    })
  })
})
