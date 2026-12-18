import react from '@vitejs/plugin-react';
import path from 'path';
import { defineConfig } from 'vitest/config';
import { VitePWA } from 'vite-plugin-pwa';

export default defineConfig({
  plugins: [
    react(),
    VitePWA({
      strategies: 'injectManifest',
      srcDir: 'src',
      filename: 'sw.ts',
      registerType: 'autoUpdate',
      injectRegister: 'auto',
      manifest: {
        name: 'Salvida – Movilidad con Dignidad',
        short_name: 'Salvida',
        description: 'Portal de gestión de transporte médico adaptado',
        theme_color: '#6b4691',
        lang: 'es',
        background_color: '#f8f9fc',
        display: 'standalone',
        orientation: 'portrait',
        scope: '/',
        start_url: '/',
        // #105: PNG icons (some platforms don't accept SVG ones to install);
        // the SVGs stay for the push notifications and the install prompt.
        icons: [
          {
            src: '/icons/icon-192.png',
            sizes: '192x192',
            type: 'image/png',
            purpose: 'any',
          },
          {
            src: '/icons/icon-512.png',
            sizes: '512x512',
            type: 'image/png',
            purpose: 'any',
          },
          {
            src: '/icons/icon-maskable-512.png',
            sizes: '512x512',
            type: 'image/png',
            purpose: 'maskable',
          },
        ],
      },
      injectManifest: {
        globPatterns: ['**/*.{js,css,html,svg,woff2}'],
      },
      devOptions: {
        enabled: false,
      },
    }),
  ],
  resolve: {
    alias: {
      '@': path.resolve(__dirname, 'src'),
    },
  },
  test: {
    environment: 'jsdom',
    setupFiles: ['./src/test/setup.ts'],
    css: false,
  },
  server: {
    hmr: process.env.DISABLE_HMR !== 'true',
    // #117: same-origin API in development too (production: vercel.json rewrites).
    proxy: {
      '/api': 'http://localhost:8000',
      '/globalKpis': 'http://localhost:8000',
      '/health': 'http://localhost:8000',
    },
  },
  build: {
    rollupOptions: {
      output: {
        manualChunks: {
          'vendor-leaflet':  ['leaflet', 'react-leaflet'],
          'vendor-tanstack': ['@tanstack/react-query'],
          'vendor-router':   ['react-router-dom'],
          'vendor-supabase': ['@supabase/supabase-js'],
        },
      },
    },
  },
});
