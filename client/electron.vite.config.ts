import { join, resolve } from 'path'
import { defineConfig, externalizeDepsPlugin } from 'electron-vite'
import vue from '@vitejs/plugin-vue'
import MonacoEditorPluginCjs from 'vite-plugin-monaco-editor'

const monacoEditorPlugin =
  (MonacoEditorPluginCjs as { default?: typeof MonacoEditorPluginCjs }).default ??
  MonacoEditorPluginCjs

export default defineConfig({
  main: {
    plugins: [externalizeDepsPlugin()]
  },
  preload: {
    plugins: [externalizeDepsPlugin()]
  },
  renderer: {
    // Force IPv4: Vite may bind only to [::1], while Electron resolves localhost to 127.0.0.1
    // and fails with ERR_FAILED / black window.
    server: {
      host: '127.0.0.1'
    },
    resolve: {
      alias: {
        '@renderer': resolve('src/renderer/src'),
        '@shared': resolve('src/shared')
      }
    },
    plugins: [
      vue(),
      monacoEditorPlugin({
        languages: ['python', 'javascript', 'typescript'],
        customDistPath(_root, buildOutDir) {
          return join(buildOutDir, 'monacoeditorwork')
        }
      })
    ]
  }
})
