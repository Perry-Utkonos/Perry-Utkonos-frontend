import { defineConfig, loadEnv } from 'vite'
import react from '@vitejs/plugin-react'

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, '.', '')
  const target = env.API_PROXY_TARGET || 'http://127.0.0.1:7000'
  return {
    plugins: [react()],
    server: {
      proxy: {
        '/api': { target, changeOrigin: true },
        '/auth': { target, changeOrigin: true },
        '/images': { target, changeOrigin: true },
        // Keep the browser Host header so the API's WebSocket Origin check matches.
        '/ws': { target, ws: true, changeOrigin: false },
      },
    },
  }
})
