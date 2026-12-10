import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import { VitePWA } from 'vite-plugin-pwa'

export default defineConfig({
  server: {
    port: 5173,
    host: "0.0.0.0",
    proxy: {
      "/api": {
        target: "http://127.0.0.1:5000",
        changeOrigin: true
      }
    }
  },
  preview: {
    port: 5173,
    host: '0.0.0.0'
  },
  plugins: [
    react(),
    VitePWA({
      registerType: 'autoUpdate',
      manifestFilename: 'manifest-v2.webmanifest',
      includeAssets: ['favicon-sphere-v2.png', 'robots.txt', 'apple-touch-icon-v2.png', 'senmutuelles-app-192.png', 'senmutuelles-app-512.png', 'senmutuelles-app-maskable-512.png', 'senmutuelles-sphere.png'],
      manifest: {
        name: 'SenMutuelles — Portail CMU',
        short_name: 'SenMutuelles',
        description: 'Plateforme régionale de la Couverture Santé Universelle (CMU) de Dakar — adhésion, cotisation, soins et prise en charge.',
        lang: 'fr',
        dir: 'ltr',
        theme_color: '#059669',
        background_color: '#ffffff',
        display: 'standalone',
        orientation: 'portrait',
        scope: '/',
        start_url: '/',
        categories: ['health', 'medical', 'finance', 'productivity'],
        // Raccourcis d'actions rapides (app installée)
        shortcuts: [
          {
            name: 'Nouvelle adhésion',
            short_name: 'Adhésion',
            description: 'Adhérer à une mutuelle de santé',
            url: '/#/services',
            icons: [{ src: '/senmutuelles-app-192.png', sizes: '192x192', type: 'image/png' }]
          },
          {
            name: 'Paiement cotisation',
            short_name: 'Payer',
            description: 'Payer votre cotisation via Orange Money / Wave',
            url: '/#/payments',
            icons: [{ src: '/senmutuelles-app-192.png', sizes: '192x192', type: 'image/png' }]
          },
          {
            name: 'Vérifier une carte CMU',
            short_name: 'Vérifier',
            description: 'Vérifier la validité d\'une carte d\'assuré',
            url: '/#/verify',
            icons: [{ src: '/senmutuelles-app-192.png', sizes: '192x192', type: 'image/png' }]
          }
        ],
        icons: [
          {
            src: '/senmutuelles-app-192.png',
            sizes: '192x192',
            type: 'image/png',
            purpose: 'any'
          },
          {
            src: '/senmutuelles-app-512.png',
            sizes: '512x512',
            type: 'image/png',
            purpose: 'any'
          },
          {
            src: '/senmutuelles-app-maskable-512.png',
            sizes: '512x512',
            type: 'image/png',
            purpose: 'maskable'
          }
        ]
      },
      workbox: {
        // Les nouvelles versions du service worker s'activent immédiatement
        // (au lieu d'attendre la fermeture de tous les onglets) et les vieux
        // precaches sont purgés automatiquement.
        skipWaiting: true,
        clientsClaim: true,
        cleanupOutdatedCaches: true,
        // Le bundle principal dépasse 6 Mio : la limite par défaut de
        // Workbox (2 Mio) refusait de le précacher et faisait ÉCHOUER le
        // build en closeBundle, donc tout déploiement était bloqué.
        // 8 Mio laisse passer le bundle actuel tout en gardant une borne
        // haute : au-delà, un fichier si volumineux ne doit pas être mis
        // en cache de façon incontrôlée.
        maximumFileSizeToCacheInBytes: 8 * 1024 * 1024,
        globPatterns: ['**/*.{js,css,html,png,svg,jpg,jpeg,woff,woff2}'],
        navigateFallbackDenylist: [/^\/api\//, /^\/assets\//, /\.[a-z0-9]+$/i],
        // Stratégies de cache avancées pour le mode hors-ligne
        runtimeCaching: [
          {
            // API backend critiques (cartes, coffre hors-ligne, mutuelles) : NetworkFirst
            urlPattern: /\/api\/(cmu-card|offline-cards-vault|mutuelles|locations|news)/,
            handler: 'NetworkFirst',
            options: {
              cacheName: 'api-cache',
              expiration: { maxEntries: 200, maxAgeSeconds: 86400 * 7 },
              networkTimeoutSeconds: 4
            }
          },
          {
            // Images et assets statiques : StaleWhileRevalidate (mise à jour en tâche de fond)
            urlPattern: /\.(?:png|jpg|jpeg|svg|gif|webp)$/,
            handler: 'StaleWhileRevalidate',
            options: {
              cacheName: 'images-cache',
              expiration: { maxEntries: 200, maxAgeSeconds: 604800 }
            }
          },
          {
            // Polices : CacheFirst longue durée
            urlPattern: /\.(?:woff|woff2|ttf|eot)$/,
            handler: 'CacheFirst',
            options: {
              cacheName: 'fonts-cache',
              expiration: { maxEntries: 30, maxAgeSeconds: 31536000 }
            }
          }
        ]
      },
      devOptions: {
        // ⚠️ Service worker désactivé en développement : il servait une copie
        // périmée des assets (les corrections semblaient « ne rien changer »).
        // Le SW reste actif uniquement dans les builds de production.
        enabled: false
      }
    })
  ],
  build: {
    sourcemap: false,
    chunkSizeWarningLimit: 800,
    rollupOptions: {
      output: {
        manualChunks(id) {
          if (id.includes("node_modules/xlsx")) return "vendor-xlsx";
          if (id.includes("node_modules/docx")) return "vendor-docx";
          if (id.includes("node_modules/recharts") || id.includes("node_modules/d3-")) return "vendor-charts";
          if (id.includes("node_modules/jspdf") || id.includes("node_modules/html2canvas")) return "vendor-pdf";
          if (id.includes("node_modules/@tanstack")) return "vendor-tanstack";
          if (id.includes("node_modules/react") || id.includes("node_modules/react-dom") || id.includes("node_modules/react-router")) return "vendor-react";
        }
      }
    }
  }
});