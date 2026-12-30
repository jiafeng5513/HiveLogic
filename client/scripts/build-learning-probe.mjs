// Inject store access only into a temporary test build, never into the packaged app.
import { build } from 'vite'
import { join, resolve } from 'node:path'
import vue from '@vitejs/plugin-vue'

await build({
  configFile: false, root: resolve('src/renderer'), base: './', logLevel: 'error',
  define: { 'import.meta.env.DEV': 'true' },
  resolve: { alias: { '@renderer': resolve('src/renderer/src'), '@shared': resolve('src/shared') } },
  plugins: [vue(), {
    name: 'learning-workbench-probe',
    transform(code, id) {
      if (id.endsWith('/renderer/src/main.ts')) return code + "\nimport '../../../scripts/workbench-probe.js'"
    }
  }],
  build: { outDir: join(process.argv[2], 'renderer'), minify: false, target: 'esnext' }
})
