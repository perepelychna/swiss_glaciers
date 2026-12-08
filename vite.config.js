import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vite';

// File names in the build: lowercase letters, digits and '-' only.
const slug = name => name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');

export default defineConfig({
  // Relative base: the same build works at a domain root, in a sub-folder, or in a preview iframe.
  base: './',
  // 3D terrain models from data/models/ are bundled as plain assets.
  assetsInclude: ['**/*.glb', '**/*.gltf', '**/*.obj', '**/*.stl', '**/*.fbx'],
  // Local dev and preview on localhost; if the port is busy Vite picks the next free one.
  server: { host: 'localhost', port: 5173, strictPort: false, open: false },
  preview: { host: 'localhost', port: 4173, strictPort: false },
  build: {
    // The hand-in folder: a fully static site that any web host can serve as is.
    outDir: 'publish',
    emptyOutDir: true,
    // Three.js is loaded as its own chunk on the main route.
    chunkSizeWarningLimit: 700,
    rollupOptions: {
      // Lowercase hex hashes, so every generated file name is lowercase (web servers are case-sensitive).
      output: {
        hashCharacters: 'hex',
        entryFileNames: chunk => `assets/${slug(chunk.name)}-[hash].js`,
        chunkFileNames: chunk => `assets/${slug(chunk.name)}-[hash].js`,
        assetFileNames: asset => `assets/${slug((asset.names?.[0] ?? asset.name ?? 'asset').replace(/\.[^.]+$/, ''))}-[hash][extname]`,
      },
      input: {
        prototype: fileURLToPath(new URL('./index.html', import.meta.url)),
        overview: fileURLToPath(new URL('./overview.html', import.meta.url)),
      },
    },
  },
});
