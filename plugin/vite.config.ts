import { defineConfig } from 'vitest/config'

// GitHub Pages serves this project site from https://mode777.github.io/exo-polyhaven/.
// Development keeps the root base so a localhost manifest is simple.
export default defineConfig(({ command }) => ({
  base:
    process.env.EXO_PLUGIN_BASE_PATH ??
    (command === 'build' ? '/exo-polyhaven/' : '/'),
  server: {
    port: 5177,
    strictPort: true,
    cors: true,
  },
  build: {
    target: 'es2022',
    rollupOptions: {
      input: ['plugin.html', 'materials.html'],
    },
  },
  test: {
    environment: 'node',
    include: ['src/**/*.test.ts'],
  },
}))
