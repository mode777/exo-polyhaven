# Poly Haven Materials for Exo

A left-side-bar material browser for the [Exo editor](https://mode777.github.io/exo-editor/).
It lists the free CC0 texture catalogue from the
[Poly Haven API](https://api.polyhaven.com), lets you choose an image format,
resolution and individual map channels, and saves the result into a new
workspace folder together with the full Poly Haven metadata.

- Manifest: `https://mode777.github.io/exo-polyhaven/exo-manifest.json`
- Marketplace: the `Exo Plugins` feed at
  `https://mode777.github.io/exo-editor/marketplace.json`

## What it does

- Adds a **Poly Haven** panel to the Exo left side bar.
- Searches and filters 800+ Poly Haven materials by name, id, tag or category;
  sorts by popularity, publish date or name.
- Opens the selected material as a subpage inside the same panel — no document
  tab and no 3D preview.
- Discovers the available texture formats (`JPG`, `PNG`, `EXR`) and resolutions
  (`1K`–`8K`) from the material's real `/files/{id}` response.
- Shows every map channel (`Diffuse`, `Normal`, `ARM`, `Displacement`, …) with
  its file size for the current format/resolution combination. Missing maps and
  files above the workspace write limit are disabled explicitly.
- Downloads the selected maps directly from Poly Haven's CDN and writes them
  through Exo's workspace file API. A browser download is never triggered.
- Always creates a fresh folder; downloading the same material again produces a
  new suffixed folder instead of overwriting anything.
- Writes a `metadata.json` containing the raw `/info/{id}` and `/files/{id}`
  payloads, the selection and source URLs.
- Rolls the new folder and every written file back if a download, write or the
  metadata write fails or the download is cancelled.

## Install

In Exo, open **Extensions**, find **Poly Haven Materials** in the `Exo Plugins`
feed, choose **Install**, then approve the consent dialog. The plugin needs:

- `workspace:read` — to resolve the destination and offer `metadata.json`.
- `workspace:files` — to create the new material folder, write map files and
  `metadata.json`, and clean up a failed download.

The plugin requires Exo `0.14.0` or newer, the first shell release with general
plugin workspace file operations.

You can also add the manifest directly to a workspace `exo.json`:

```json
{
  "schemaVersion": 1,
  "plugins": [
    {
      "manifest": "https://mode777.github.io/exo-polyhaven/exo-manifest.json",
      "enabled": true
    }
  ]
}
```

## Using it

1. Open the **Poly Haven** activity-bar item.
2. Search or filter the catalogue and select a material.
3. Pick a **format** and **resolution**. The map list updates to show only what
   Poly Haven actually publishes for that combination.
4. Tick the maps to download. **All** and **None** are shortcuts; the estimate
   shows the file count and total size.
5. Choose a **destination folder** at the workspace root (default `PolyHaven`)
   and press **Download**.
6. On success the panel shows the new folder. **Open metadata.json** opens it in
   an Exo editor tab.

### Saved layout

```text
PolyHaven/
└── rocky_terrain_02/
    ├── rocky_terrain_02_arm_1k.jpg
    ├── rocky_terrain_02_diff_1k.jpg
    ├── rocky_terrain_02_nor_gl_1k.jpg
    └── metadata.json
```

A second download of the same material creates
`PolyHaven/rocky_terrain_02-2/`, then `-3`, and so on. The folder and file names
come from Poly Haven's own file URLs, sanitised to the workspace-safe character
set.

`metadata.json` has this shape:

```json
{
  "schemaVersion": 1,
  "generator": {
    "name": "Poly Haven Materials",
    "pluginId": "com.mode777.polyhaven",
    "version": "0.1.0"
  },
  "savedAt": "2026-12-15T00:00:00.000Z",
  "source": {
    "provider": "Poly Haven",
    "api": "https://api.polyhaven.com",
    "site": "https://polyhaven.com/a/rocky_terrain_02",
    "assetId": "rocky_terrain_02",
    "license": "CC0",
    "attribution": "Poly Haven (polyhaven.com), CC0"
  },
  "selection": {
    "format": "jpg",
    "resolution": "1k",
    "folder": "/PolyHaven/rocky_terrain_02",
    "maps": [
      {
        "key": "Diffuse",
        "label": "Diffuse / base colour",
        "file": "rocky_terrain_02_diff_1k.jpg",
        "format": "jpg",
        "resolution": "1k",
        "size": 843188,
        "url": "https://dl.polyhaven.org/…/rocky_terrain_02_diff_1k.jpg",
        "md5": "cf604d3868398a6a996cb5ba330dd3ab"
      }
    ]
  },
  "asset": {},
  "files": {}
}
```

`asset` and `files` contain the unmodified API responses, so a later tool can
recreate any other resolution or map without guessing.

### Limits

- **8 MiB per file** — the Exo general workspace file-operation limit. Maps
  above it are disabled for that format/resolution; a smaller resolution or JPG
  is usually enough.
- **60 MiB per download** — this plugin's own safety margin inside Exo's 64 MiB
  per-plugin, per-workspace live-byte budget. The budget includes earlier
  downloads, so a large second download can still be rejected by Exo; delete an
  older folder or choose fewer maps.
- Only texture maps are saved. Native `.blend`, `.gltf` and `.mtlx` packages are
  intentionally out of scope.

## Development

```bash
npm install
npm run dev --workspace plugin     # http://localhost:5177/
```

Add the development manifest to a workspace `exo.json`:

```json
{
  "schemaVersion": 1,
  "plugins": [{ "manifest": "http://localhost:5177/exo-manifest.json" }]
}
```

Then open the deployed Exo shell at <https://mode777.github.io/exo-editor/> and
approve the localhost plugin. The shell's CSP allows `http://localhost:*` plugin
frames for development.

Useful checks:

```bash
npm run typecheck --workspace plugin
npm test --workspace plugin
npm run build --workspace plugin
```

The test suite covers the file-map parser, format/resolution discovery,
selection pruning, safe file and folder names, destination validation, the
metadata document, folder allocation, rollback, the download size guard, a
jsdom mount of the detail subpage covering option rendering, selection,
destination rejection, saving, opening `metadata.json` and numbered folders, and
a jsdom panel flow covering catalogue paging, category/search filters, opening
the detail subpage and returning with Escape. Tests run in Node/jsdom and do not
need a browser.

## Deployment

`.github/workflows/deploy.yml` builds `plugin/dist` and publishes it to GitHub
Pages on every push to `main`. Pages uses the **GitHub Actions** source, not a
branch.

The Vite build base is `/exo-polyhaven/`; override it with
`EXO_PLUGIN_BASE_PATH` when hosting under another path. The manifest URL must
match the deployed base or its controller and panel pages will not resolve.

The plugin is listed in the Exo marketplace feed at
`exo-editor/marketplace/marketplace.json`. After a successful Pages deployment,
that feed entry points at the new manifest.

## Project layout

```text
plugin/
  plugin.html                 controller page (hidden registration frame)
  materials.html              left side-bar panel
  public/exo-manifest.json    identity, permission and panel declaration
  src/controller.ts           registers the panel and completes
  src/materials.ts            catalogue UI, filters, paging, panel navigation
  src/detail.ts               detail subpage, options, map selection, save flow
  src/api.ts                  Poly Haven API requests and response validation
  src/material.ts             pure catalogue, naming, path and metadata logic
  src/saver.ts                download, folder allocation, writes and rollback
  src/format.ts               display formatting
  src/messages.ts             user-facing error text
  src/dom.ts                  DOM and best-effort destination storage helpers
sdk/                          vendored @exo/plugin-sdk 1.12.0 (unmodified)
```

## Data, licensing and privacy

- Poly Haven's assets are published under **CC0**. This repository does not
  redistribute any Poly Haven asset; the plugin fetches them at download time.
- The plugin talks only to `api.polyhaven.com`, `dl.polyhaven.org` and
  `cdn.polyhaven.com`. Requests omit credentials and the referrer.
- Nothing is sent to a server owned by this project. There is no account, no
  analytics and no proxy.
- Destination-folder preference is attempted in the plugin origin's
  `localStorage` when available. It is best-effort: because the deployed plugin
  shares `mode777.github.io` with the shell, Exo runs it in an opaque sandbox
  without storage, so the preference can reset between sessions. During
  localhost development the plugin is cross-origin and can keep it.
- The plugin source is MIT licensed. Poly Haven's API terms and CC0 terms apply
  to the catalogue and assets.

## License

MIT © Alex Klingenbeck. Poly Haven and its assets are the property of their
respective authors and are provided under CC0 by Poly Haven.
