import path from 'path';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import { VitePWA } from 'vite-plugin-pwa';
import { defineConfig } from 'vite';


const rawPort = process.env.PORT || '23998';
const port = Number(rawPort);
const basePath = process.env.BASE_PATH || '/';
const apiOrigin = process.env.API_ORIGIN || 'http://127.0.0.1:8080';
const backendProxy = () => ({
  '/uploads': {
    target: apiOrigin,
    changeOrigin: true,
  },
  '/api': {
    target: apiOrigin,
    changeOrigin: true,
  },
});

export default defineConfig({
  base: basePath,
  plugins: [
    react(),
    tailwindcss(),
    VitePWA({
      registerType: "autoUpdate",
      workbox: {
        globPatterns: ["**/*.{js,css,html,ico,png,svg}"],
      },
      manifest: {
        name: "SpeakUp Coach",
        short_name: "SpeakUp",
        description: "Practice public speaking with AI coaching feedback.",
        start_url: "/",
        display: "standalone",
        background_color: "#0f0f0f",
        theme_color: "#d97706",
        icons: [
          { src: "/icon-192.png", sizes: "192x192", type: "image/png" },
          { src: "/icon-512.png", sizes: "512x512", type: "image/png" },
        ],
      },
    }),
  ],
  resolve: {
    alias: {
      '@': path.resolve(import.meta.dirname, 'src'),
      '@assets': path.resolve(
        import.meta.dirname,
        '..',
        '..',
        'attached_assets',
      ),
    },
    dedupe: ['react', 'react-dom'],
  },
  root: path.resolve(import.meta.dirname),
  build: {
    outDir: path.resolve(import.meta.dirname, 'dist/public'),
    emptyOutDir: true,
  },
  server: {
    port,
    strictPort: true,
    host: '0.0.0.0',
    allowedHosts: true,
    fs: {
      strict: true,
    },
    proxy: backendProxy(),
  },
  preview: {
    port,
    host: '0.0.0.0',
    allowedHosts: true,
    proxy: backendProxy(),
  },
});
