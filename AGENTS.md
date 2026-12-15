# AGENTS.md

`exo-polyhaven` is a Poly Haven material browser panel for the Exo editor. This
file records the constraints that are easy to break accidentally.

## Hard rules

- **Work directly on `main` and push to `main`.** There are no feature branches;
  a push triggers the GitHub Pages deployment workflow.
- **No hand-written protocol.** Both pages use `connectBrowserPlugin()` from the
  vendored SDK. Never add a raw `postMessage`, envelope, handshake, handshake
  reply or origin check.
- **The SDK stays unmodified.** `sdk/` is a vendored copy of
  `@exo/plugin-sdk` 1.12.0 from `mode777/exo-editor`. Update it by re-copying
  `packages/plugin-sdk` upstream and bumping `plugin/package.json`, never by
  editing `sdk/` in place.
- **The manifest is exact.** Unknown manifest fields reject the whole manifest.
  The only contribution is the `materials` primary panel; there is deliberately
  no file editor and no content view. Adding `workspace:files` requires
  `engines.exo` at or above `0.14.0`, the first shell with general plugin file
  operations.
- **Live in the left sidebar.** Browsing and the material detail page are two
  states of the same panel frame. Do not add a document tab, content view or
  3D/image material preview. A material thumbnail in the detail header is fine.
- **Writes only through Exo's workspace file API.** Downloads use `mkdir` and
  `writeFile` from the SDK; never create an `<a download>`, a Blob URL, a
  `FileSystemHandle` or a browser download. The Exo shell owns workspace
  permission and path validation. `requestNewFile` is not used because it opens
  a Save As dialog and writes only one file.
- **Every save creates a new folder.** `allocateFolder` probes `exists()` and
  `mkdir()` until it finds a free name (`id`, `id-2`, `id-3`, …). Never write
  into an existing material folder, never overwrite an existing map, and never
  reuse the previous folder on a retry.
- **A save is maps plus metadata.** The folder must contain the selected texture
  maps under their API file names and one `metadata.json` containing the raw
  `/info/{id}` and `/files/{id}` payloads, the source URLs and the selection.
  There is no native `.blend`/`.gltf`/`.mtlx` download path.
- **Rollback is mandatory.** If any map download, write or the metadata write
  fails — or the user cancels — delete the written files and then the new empty
  folder. Delete files in reverse order and tolerate cleanup failures. Never
  leave a partial material folder without reporting it.
- **Respect the write limits.** The shell caps one workspace file at 8 MiB and
  one plugin identity at 64 MiB live bytes per workspace session. The UI
  disables maps above the per-file cap and the saver enforces a 60 MiB
  per-download safety margin with `MAX_SAVE_TOTAL_BYTES`. Do not raise the
  hard-coded limits without checking the contracts.
- **Poly Haven is the only data source.** Catalogue:
  `https://api.polyhaven.com/assets?t=textures`; detail:
  `/info/{id}`; files: `/files/{id}`; bytes:
  `https://dl.polyhaven.org/...`; thumbnails: `https://cdn.polyhaven.com/...`.
  Never mirror or commit catalogue or asset files. Do not add a second provider
  or a server proxy.
- **Do not infer formats, resolutions or maps.** Parse them from the `/files`
  response. Model packages (`blend`, `gltf`, `mtlx`, `include`) share that object
  and must be excluded; a map is only a map when it has an `jpg`, `png` or `exr`
  (or other image) file descriptor with an `https` URL and a byte size.
- **No fixed-size assumptions.** Read `limits.maxFileSize` from `shell/init`
  and cap it at `MAX_WORKSPACE_FILE_BYTES`. Request caps may change between
  shells.
- **Styling follows the shell theme.** `materials.html` imports
  `@exo/plugin-sdk/theme.css` before `styles.css`; the panel calls `applyTheme`
  with `shell/init.theme`. Use the semantic `--exo-*` tokens. Do not add a
  second palette, raw component colours or `prefers-color-scheme` overrides
  after the handshake. Honour `prefers-reduced-motion`.
- **Storage is best-effort.** The deployed plugin is served from
  `mode777.github.io/exo-polyhaven`, the same origin as the shell, so Exo runs
  it with an opaque sandbox and no `localStorage`, IndexedDB or cookies. A
  localhost development copy is cross-origin and may have storage. Every storage
  access is wrapped and failure is ignored. Never make a save or a filter depend
  on persisted state.
- **No shell DOM.** The panel runs in its own iframe and owns only its document.
  Never reach for a parent node or a workspace handle.
- **No asset redistribution.** Link to Poly Haven's CDN; do not vendor, mirror or
  commit textures, thumbnails or catalogue JSON.
- **The feed is discovery only.** Publishing means adding a feed entry in
  `exo-editor/marketplace/marketplace.json`, not granting capabilities. The
  manifest remains authoritative after install.

## Architecture

- `plugin/src/controller.ts` — register-mode handshake, registers the `materials`
  panel, asserts the acknowledgement.
- `plugin/src/materials.ts` — boot, catalogue load, local search/category/sort,
  30-card paging, thumbnail cards, panel/detail switching, Escape-to-back and
  disposal. The catalogue is fetched once per panel mount; the API has no
  server-side material search worth a second request.
- `plugin/src/detail.ts` — the in-panel detail subpage: fetches `/info` and
  `/files` together, normalises metadata, renders format/resolution segments and
  map checkboxes, prunes selections on option changes, validates the
  destination, runs the save state machine, progress, cancel and success.
- `plugin/src/api.ts` — CORS JSON fetches with abort/timeout, defensive
  catalogue/info/files parsing and the `PolyHavenError` vocabulary.
- `plugin/src/material.ts` — pure logic: file-map extraction, format/resolution
  ordering, defaults, selection pruning, safe file names, destination
  normalisation, numbered folder names and `metadata.json` construction.
- `plugin/src/saver.ts` — folder allocation, `downloadBytes`, create-only writes,
  metadata writing and reverse-order rollback. `WorkspaceWriter` is the narrow
  SDK surface, so tests use an in-memory writer.
- `plugin/src/format.ts` — byte/count/date/dimension display.
- `plugin/src/messages.ts` — stable protocol/download errors to user text.
- `plugin/src/dom.ts` — element lookup, tiny DOM helpers and best-effort
  destination storage.
- `plugin/public/exo-manifest.json` — identity, `workspace:read` +
  `workspace:files`, and exactly one primary panel.

## UI rules

- The panel is narrow. Keep two-column card grids and single-column forms;
  controls must not overflow at ~220 px.
- A card is a `<button>` with an accessible name. Map rows are labels wrapping
  a checkbox, formatted/ resolution choices are radio inputs inside labels.
- **No `<form>` elements.** Exo mounts the plugin frame without `allow-forms`,
  so the browser blocks every native form submission. Use `<div>` containers,
  `type="button"` buttons and explicit click/Enter key handlers; never rely on
  `submit` events.
- Use `aria-live` for status and save progress, `aria-current` for the selected
  card, and move focus to the detail heading after a load.
- Disabled maps must say why in their title: unavailable at the chosen
  combination, or above the per-file limit.
- The success state names the absolute workspace folder and offers
  **Open metadata.json** through `view.openFile()`.
- Do not make the detail page a tab, and do not show a material preview beyond
  the thumbnail.

## Verification

```bash
npm run typecheck --workspace plugin
npm test --workspace plugin
npm run build --workspace plugin
```

The unit suite runs in Node/jsdom. It covers parsing, selection, naming, path
validation, metadata, folder allocation, rollback, the download size guard, the
detail subpage's save flow and the panel's catalogue/filter/detail flow with an
in-memory workspace writer. There is no browser end-to-end suite in this
repository yet; when adding one, run it against the **deployed** Exo shell, not
a local copy.

Before pushing, also inspect `plugin/dist`: it must contain `exo-manifest.json`,
`icon.svg`, `plugin.html`, `materials.html` and the hashed assets, and every
page must reference `/exo-polyhaven/` assets in the production build.

## Deployment and publishing

- `.github/workflows/deploy.yml` runs `npm ci`, typecheck, tests and the Vite
  build, then uploads `plugin/dist` to GitHub Pages.
- Repository Pages source must be **GitHub Actions**.
- The manifest URL is
  `https://mode777.github.io/exo-polyhaven/exo-manifest.json`. `vite.config.ts`
  must keep `base: '/exo-polyhaven/'` for production.
- After the Pages deployment is green, the marketplace entry lives in
  `/home/agent/workspace/exo-editor/marketplace/marketplace.json`. Add one feed
  object with the absolute manifest URL and display metadata, run
  `npm run check:marketplace --workspace @exo/shell` if available, commit, and
  push `exo-editor` `main`. The feed deploys through that repository's workflow.
- Never add a feed entry before the Pages manifest returns 200 with
  `content-type: application/json` and `access-control-allow-origin: *`.
