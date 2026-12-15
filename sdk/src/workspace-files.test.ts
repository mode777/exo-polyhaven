import { describe, expect, it } from 'vitest'
import { connectPlugin } from './handshake'
import { MAX_WORKSPACE_FILE_BYTES, type EditorInit, type ViewInit } from './protocol'
import { FakePluginTransport } from './testing'

const SHELL_ORIGIN = 'https://editor.example.com'
const SESSION_ID = 'session-1'

const CAPABILITIES: EditorInit['capabilities'] = {
  read: true,
  write: true,
  requestFiles: true,
  filePicker: true,
  createFile: true,
  workspaceFiles: true,
  directoryListing: true,
  localEvents: true,
  openFile: true,
  openView: true,
  requestPanel: true,
  commands: true,
  editorContext: true,
}

function init(overrides: Partial<EditorInit> = {}): EditorInit {
  return {
    protocolVersion: '1',
    mode: 'editor',
    sessionId: SESSION_ID,
    plugin: { id: 'com.example.template', version: '1.0.0' },
    shell: { version: '0.14.0', origin: SHELL_ORIGIN },
    workspace: { name: 'demo' },
    theme: 'dark',
    permissions: ['workspace:read', 'workspace:files'],
    locale: 'en',
    settings: {},
    file: {
      path: '/notes.txt',
      name: 'notes.txt',
      dir: '/',
      size: 5,
      mtime: 1000,
      version: 'v1',
    },
    editor: null,
    capabilities: CAPABILITIES,
    limits: { maxFileSize: 10 * 1024 * 1024, maxRequestBytes: 16 * 1024 * 1024 },
    ...overrides,
  }
}

function viewInit(overrides: Partial<ViewInit> = {}): ViewInit {
  return {
    protocolVersion: '1',
    mode: 'view',
    sessionId: SESSION_ID,
    plugin: { id: 'com.example.template', version: '1.0.0' },
    shell: { version: '0.14.0', origin: SHELL_ORIGIN },
    workspace: { name: 'demo' },
    theme: 'dark',
    permissions: ['workspace:read', 'workspace:files'],
    locale: 'en',
    settings: {},
    view: { kind: 'panel', id: 'files', title: 'Files', instanceId: 'view-1' },
    activeContentView: null,
    activeEditor: null,
    capabilities: CAPABILITIES,
    limits: { maxFileSize: 10 * 1024 * 1024, maxRequestBytes: 16 * 1024 * 1024 },
    ...overrides,
  }
}

async function connect(overrides: Partial<EditorInit> = {}) {
  const transport = new FakePluginTransport({
    hostOrigin: SHELL_ORIGIN,
    sessionId: SESSION_ID,
    mode: 'editor',
  })
  const promise = connectPlugin({ transport })
  transport.emit({ exo: 1, type: 'shell/init', payload: init(overrides) })
  const connection = await promise
  if (connection.mode !== 'editor') throw new Error('expected editor mode')
  return { transport, editor: connection.editor }
}

async function connectView(overrides: Partial<ViewInit> = {}) {
  const transport = new FakePluginTransport({
    hostOrigin: SHELL_ORIGIN,
    sessionId: SESSION_ID,
    mode: 'view',
  })
  const promise = connectPlugin({ transport })
  transport.emit({ exo: 1, type: 'shell/init', payload: viewInit(overrides) })
  const connection = await promise
  if (connection.mode !== 'view') throw new Error('expected view mode')
  return { transport, view: connection.view }
}

function postedId(transport: FakePluginTransport, type: string): string {
  const envelope = transport.last(type)
  if (!envelope?.id) throw new Error(`no ${type} id`)
  return envelope.id
}

describe('workspace file client', () => {
  it('creates a directory and resolves the normalized path', async () => {
    const { transport, editor } = await connect()
    const pending = editor.mkdir('/cache', { recursive: true })
    const id = postedId(transport, 'plugin/mkdir')
    expect(transport.last('plugin/mkdir')?.payload).toEqual({
      path: '/cache',
      recursive: true,
    })
    transport.emit({
      exo: 1,
      type: 'shell/mkdir-result',
      replyTo: id,
      payload: { path: '/cache' },
    })
    await expect(pending).resolves.toEqual({ path: '/cache' })
  })

  it('writes text and bytes with create/replace options', async () => {
    const { transport, editor } = await connect()
    const text = editor.writeFile('/cache/a.txt', 'hello', {
      create: true,
      replace: false,
      expectedVersion: 'm1',
    })
    const textId = postedId(transport, 'plugin/write-file')
    expect(transport.last('plugin/write-file')?.payload).toEqual({
      path: '/cache/a.txt',
      text: 'hello',
      create: true,
      replace: false,
      expectedVersion: 'm1',
    })
    transport.emit({
      exo: 1,
      type: 'shell/write-result',
      replyTo: textId,
      payload: { path: '/cache/a.txt', version: 'm2' },
    })
    await expect(text).resolves.toEqual({ path: '/cache/a.txt', version: 'm2' })

    const source = new Uint8Array([0, 128, 255])
    const binary = editor.writeFile('/cache/a.bin', source)
    const binaryId = postedId(transport, 'plugin/write-file')
    const payload = transport.last('plugin/write-file')?.payload as { bytes: ArrayBuffer }
    expect(Array.from(new Uint8Array(payload.bytes))).toEqual([0, 128, 255])
    source.fill(1)
    expect(Array.from(new Uint8Array(payload.bytes))).toEqual([0, 128, 255])
    transport.emit({
      exo: 1,
      type: 'shell/write-result',
      replyTo: binaryId,
      payload: { path: '/cache/a.bin', version: 'm3' },
    })
    await expect(binary).resolves.toMatchObject({ path: '/cache/a.bin', version: 'm3' })
  })

  it('preflights support, permission, flags and size before sending', async () => {
    const { transport, editor } = await connect()
    await expect(
      editor.writeFile('/cache/a.txt', 'x', { create: false, replace: false }),
    ).rejects.toMatchObject({ code: 'protocol-violation' })
    await expect(
      editor.writeFile('/cache/a.txt', new Uint8Array(MAX_WORKSPACE_FILE_BYTES + 1)),
    ).rejects.toMatchObject({ code: 'too-large' })
    expect(transport.posted.filter((item) => item.type === 'plugin/write-file')).toHaveLength(0)

    const old = await connect({
      capabilities: { ...CAPABILITIES, workspaceFiles: false },
    })
    await expect(old.editor.stat('/notes.txt')).rejects.toMatchObject({
      code: 'unsupported-message',
    })
    expect(old.transport.posted.filter((item) => item.type === 'plugin/stat')).toHaveLength(0)

    const readOnly = await connect({
      permissions: ['workspace:read'],
    })
    await expect(readOnly.editor.deleteFile('/notes.txt')).rejects.toMatchObject({
      code: 'permission-denied',
    })
    expect(
      readOnly.transport.posted.filter((item) => item.type === 'plugin/delete-file'),
    ).toHaveLength(0)
  })

  it('rejects a relative path from a view and accepts a rooted path', async () => {
    const { transport, view } = await connectView()
    await expect(view.mkdir('cache')).rejects.toMatchObject({ code: 'permission-denied' })
    expect(transport.posted.filter((item) => item.type === 'plugin/mkdir')).toHaveLength(0)

    const pending = view.mkdir('/cache')
    const id = postedId(transport, 'plugin/mkdir')
    transport.emit({
      exo: 1,
      type: 'shell/mkdir-result',
      replyTo: id,
      payload: { path: '/cache' },
    })
    await expect(pending).resolves.toEqual({ path: '/cache' })
  })

  it('deletes files and empty directories and stats paths', async () => {
    const { transport, editor } = await connect()
    const file = editor.deleteFile('/cache/a.txt')
    const fileId = postedId(transport, 'plugin/delete-file')
    transport.emit({
      exo: 1,
      type: 'shell/delete-result',
      replyTo: fileId,
      payload: { path: '/cache/a.txt' },
    })
    await expect(file).resolves.toEqual({ path: '/cache/a.txt' })

    const directory = editor.deleteDirectory('/cache')
    const directoryId = postedId(transport, 'plugin/delete-directory')
    transport.emit({
      exo: 1,
      type: 'shell/delete-result',
      replyTo: directoryId,
      payload: { path: '/cache' },
    })
    await expect(directory).resolves.toEqual({ path: '/cache' })

    const stat = editor.stat('/notes.txt')
    const statId = postedId(transport, 'plugin/stat')
    transport.emit({
      exo: 1,
      type: 'shell/stat-result',
      replyTo: statId,
      payload: { path: '/notes.txt', kind: 'file', size: 5, version: 'v1' },
    })
    await expect(stat).resolves.toEqual({
      path: '/notes.txt',
      kind: 'file',
      size: 5,
      version: 'v1',
    })
  })

  it('maps only not-found to exists=false', async () => {
    const { transport, editor } = await connect()
    const missing = editor.exists('/missing.txt')
    const missingId = postedId(transport, 'plugin/stat')
    transport.emit({
      exo: 1,
      type: 'shell/error',
      replyTo: missingId,
      payload: { code: 'not-found' },
    })
    await expect(missing).resolves.toBe(false)

    const denied = editor.exists('/secret.txt')
    const deniedId = postedId(transport, 'plugin/stat')
    transport.emit({
      exo: 1,
      type: 'shell/error',
      replyTo: deniedId,
      payload: { code: 'permission-denied' },
    })
    await expect(denied).rejects.toMatchObject({ code: 'permission-denied' })

    const present = editor.exists('/notes.txt')
    const presentId = postedId(transport, 'plugin/stat')
    transport.emit({
      exo: 1,
      type: 'shell/stat-result',
      replyTo: presentId,
      payload: { path: '/notes.txt', kind: 'directory' },
    })
    await expect(present).resolves.toBe(true)
  })

  it('rejects malformed results as protocol violations', async () => {
    const { transport, editor } = await connect()
    const write = editor.writeFile('/notes.txt', 'x')
    const writeId = postedId(transport, 'plugin/write-file')
    transport.emit({
      exo: 1,
      type: 'shell/write-result',
      replyTo: writeId,
      payload: { path: 42 },
    })
    await expect(write).rejects.toMatchObject({ code: 'protocol-violation' })

    const stat = editor.stat('/notes.txt')
    const statId = postedId(transport, 'plugin/stat')
    transport.emit({
      exo: 1,
      type: 'shell/stat-result',
      replyTo: statId,
      payload: { path: '/notes.txt', kind: 'file' },
    })
    await expect(stat).rejects.toMatchObject({ code: 'protocol-violation' })
  })
})
