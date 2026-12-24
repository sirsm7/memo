import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import { VitePWA } from 'vite-plugin-pwa';

export default defineConfig({
  base: '/',
  plugins: [
    react(),
    tailwindcss(),
    VitePWA({
      registerType: 'autoUpdate',
      injectRegister: 'script',
      includeAssets: ['assets/icoppdag.png'],
      manifest: {
        name: 'Memo@AG | PPD Alor Gajah',
        short_name: 'Memo@AG',
        description: 'Platform pengurusan memo dan surat rasmi rentas sektor PPD Alor Gajah.',
        lang: 'ms',
        theme_color: '#0f766e',
        background_color: '#f4f7f9',
        display: 'standalone',
        start_url: '/',
        scope: '/',
        icons: [
          {
            src: '/assets/icoppdag.png',
            sizes: '450x350',
            type: 'image/png',
            purpose: 'any'
          }
        ]
      },
      workbox: {
        cleanupOutdatedCaches: true,
        globPatterns: ['**/*.{js,css,html,ico,png,svg,webp,woff2}'],
        navigateFallback: '/index.html',
        navigateFallbackDenylist: [
          /^\/api\//,
          /^\/assets\//,
          /^\/sw\.js$/,
          /^\/registerSW\.js$/,
          /^\/manifest\.webmanifest$/
        ],
        runtimeCaching: [
          {
            urlPattern: ({ url }) => url.origin === self.location.origin && url.pathname.startsWith('/api/'),
            handler: 'NetworkOnly'
          },
          {
            urlPattern: /^https:\/\/seber\.tech4ag\.my\//,
            handler: 'NetworkOnly'
          },
          {
            urlPattern: /^https:\/\/script\.google\.com\//,
            handler: 'NetworkOnly'
          },
          {
            urlPattern: /^https:\/\/script\.googleusercontent\.com\//,
            handler: 'NetworkOnly'
          }
        ]
      }
    })
  ],
  build: {
    sourcemap: false,
    rollupOptions: {
      output: {
        manualChunks: {
          supabase: ['@supabase/supabase-js'],
          icons: ['lucide-react']
        }
      }
    }
  }
});