/// <reference types="vitest" />

import legacy from '@vitejs/plugin-legacy'
import react from '@vitejs/plugin-react'
import { existsSync } from 'node:fs'
import { defineConfig } from 'vite'

// https://vitejs.dev/config/
export default defineConfig({
  // Las notificaciones push solo se activan si el APK lleva la configuración de Firebase (sin ella la app se cerraría)
  define: { __PUSH_LISTO__: JSON.stringify(existsSync('android/app/google-services.json')) },
  plugins: [
    react(),
    legacy()
  ],
  test: {
    globals: true,
    environment: 'jsdom',
    setupFiles: './src/setupTests.ts',
  }
})
