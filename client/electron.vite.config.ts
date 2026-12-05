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
