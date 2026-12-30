import { readFileSync } from 'node:fs';
import { version } from './package.json';
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { VitePWA } from 'vite-plugin-pwa';
import path from 'path';

// https://vitejs.dev/config/
const currentNotes =
  readFileSync('CHANGELOG.md', 'utf8')
    .replace(/\r/g, '')
    .split('## ' + version + '\n')[1]
    ?.split('\n## ')[0]
    .split('\n')
    .filter((line) => line.startsWith('- '))
    .map((line) => '• ' + line.slice(2))
    .join('\n') || '';
export default defineConfig({
  define: { __NEWS_NOTES__: JSON.stringify(currentNotes) },
  base: './', // Strictly relative paths for GitHub Pages asset resolution
  resolve: {
    alias: {
      '@': path.resolve(__dirname, './src'),
    },
  },
  build: {
    rollupOptions: {
      output: {
        manualChunks(id) {
          if (id.includes('/node_modules/')) {
            if (id.includes('/@supabase/')) return 'supabase';
            if (
              id.includes('/framer-motion/') ||
              id.includes('/motion-dom/') ||
              id.includes('/motion-utils/')
            )
              return 'motion';
            if (/\/node_modules\/(react|react-dom|scheduler)\//.test(id)) return 'react';
          }
        },
      },
    },
  },
  plugins: [
    react(),
    VitePWA({
      registerType: 'autoUpdate',
      injectRegister: 'auto',
      includeAssets: [
        'favicon.svg',
        'icon.svg',
        'apple-touch-icon.png',
        'pwa-192x192.png',
        'pwa-512x512.png',
        'maskable-icon.png',
      ],
      manifest: {
        id: 'https://stasochec.github.io/VozMess/',
        start_url: 'https://stasochec.github.io/VozMess/',
        scope: 'https://stasochec.github.io/VozMess/',
        name: 'Vozduxan Web',
        short_name: 'Vozduxan',
        description: 'Личные чаты, группы и каналы Vozduxan',
        theme_color: '#111216',
        background_color: '#111216',
        display: 'standalone',
        icons: [
          {
            src: 'pwa-192x192.png',
            sizes: '192x192',
            type: 'image/png',
            purpose: 'any',
          },
          {
            src: 'pwa-512x512.png',
            sizes: '512x512',
            type: 'image/png',
            purpose: 'any',
          },
          {
            src: 'maskable-icon.png',
            sizes: '512x512',
            type: 'image/png',
            purpose: 'maskable',
          },
        ],
      },
      workbox: {
        importScripts: ['push-preview.js', 'push-sw.js'],
        globPatterns: ['**/*.{js,css,html,ico,png,svg,webp,woff2}'],
        globIgnores: [
          '**/EmojiPicker-*.js',
          '**/deferredPicker-*.js',
          '**/GifPicker-*.js',
          '**/SecureChat-*.js',
          '**/emoji/*.png',
        ],
        runtimeCaching: [
          {
            urlPattern: /\/assets\/(EmojiPicker|deferredPicker|GifPicker)-[^/]+\.js$/,
            handler: 'CacheFirst',
            options: {
              cacheName: 'emoji-catalog',
              expiration: { maxEntries: 8, maxAgeSeconds: 30 * 24 * 60 * 60 },
            },
          },
          {
            urlPattern: ({ url, sameOrigin }) =>
              sameOrigin && /\/(emoji\/[a-z]+\.png|gifs\/[a-z]+\.gif)$/.test(url.pathname),
            handler: 'CacheFirst',
            options: {
              cacheName: 'vozduxan-emoji-pack-31',
              expiration: { maxEntries: 24, maxAgeSeconds: 30 * 24 * 60 * 60 },
            },
          },
        ],
      },
    }),
  ],
});
