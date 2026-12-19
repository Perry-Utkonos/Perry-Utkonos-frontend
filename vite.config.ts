import { existsSync } from 'node:fs'
import { resolve } from 'node:path'
import { defineConfig, loadEnv } from 'vite'
import react from '@vitejs/plugin-react'

const projectRoot = process.cwd()

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, '.', '')
  const target = env.API_PROXY_TARGET || 'http://127.0.0.1:7000'
  return {
    plugins: [react()],
    server: {
      proxy: {
        '/api': { target, changeOrigin: true },
        '/auth': { target, changeOrigin: true },
        '/images': {
          target, changeOrigin: true,
          bypass(req) {
            const name = decodeURIComponent((req.url ?? '').split('?')[0].replace(/^\/images\//, ''))
            if (name && !name.includes('/') && !name.includes('..') && existsSync(resolve(projectRoot, 'public', 'images', name))) return req.url
          },
        },
        // Keep the browser Host header so the API's WebSocket Origin check matches.
        '/ws': { target, ws: true, changeOrigin: false },
      },
    },
  }
})
