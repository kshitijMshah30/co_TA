/// <reference types="vitest/config" />
import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'

// https://vite.dev/config/
export default defineConfig({
  plugins: [react(), tailwindcss()],
  server: {
    port: 5173,
    // Codespaces serves the dev server through a *.app.github.dev address; Vite blocks unknown hosts.
    allowedHosts: process.env.CODESPACES ? ['.app.github.dev'] : undefined,
    // Sign-in and chat history go to the student server on the same origin, as they will in
    // production (docs/SERVER.md). Locally that is `npm run server`; unused in the default local mode.
    proxy: {
      // xfwd adds X-Forwarded-For so a server started with TRUST_PROXY=1 sees each student's address.
      '/auth': { target: process.env.SERVER_PROXY_TARGET ?? 'http://localhost:8001', xfwd: true },
      '/api/history': { target: process.env.SERVER_PROXY_TARGET ?? 'http://localhost:8001', xfwd: true },
      '/api/courses': { target: process.env.SERVER_PROXY_TARGET ?? 'http://localhost:8001', xfwd: true },
      '/api/enrollments': { target: process.env.SERVER_PROXY_TARGET ?? 'http://localhost:8001', xfwd: true },
      '/api/labs': { target: process.env.SERVER_PROXY_TARGET ?? 'http://localhost:8001', xfwd: true },
      '/api/boards': { target: process.env.SERVER_PROXY_TARGET ?? 'http://localhost:8001', xfwd: true },
      '/api/lab-sessions': { target: process.env.SERVER_PROXY_TARGET ?? 'http://localhost:8001', xfwd: true },
      // Questions to the TA, relayed to the Intelligence API v0.1 (VITE_ASK_VIA=relay; docs/INTEGRATION.md).
      '/api/ai-ta': { target: process.env.SERVER_PROXY_TARGET ?? 'http://localhost:8001', xfwd: true },
    },
  },
  test: {
    environment: 'node',
    include: ['src/**/__tests__/**/*.test.ts'],
  },
})
