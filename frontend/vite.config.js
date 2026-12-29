import { defineConfig } from 'vite'
export default defineConfig({
  server: { proxy: { '/api': 'http://127.0.0.1:8180', '/actuator/health/readiness': 'http://127.0.0.1:8180' } }
})
