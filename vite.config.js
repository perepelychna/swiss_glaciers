import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vite';

export default defineConfig({
  // Relative base: the same build works at a domain root, in a sub-folder, or in a preview iframe.
  base: './',
  // 3D terrain models from data/models/ are bundled as plain assets.
  assetsInclude: ['**/*.glb', '**/*.gltf', '**/*.obj', '**/*.stl', '**/*.fbx'],
  // Local dev and preview on localhost; if the port is busy Vite picks the next free one.
  server: { host: 'localhost', port: 5173, strictPort: false, open: false },
  preview: { host: 'localhost', port: 4173, strictPort: false },
  build: {
    // Three.js is loaded as its own chunk on the main route.
    chunkSizeWarningLimit: 700,
    rollupOptions: {
      input: {
        prototype: fileURLToPath(new URL('./index.html', import.meta.url)),
        overview: fileURLToPath(new URL('./overview.html', import.meta.url)),
      },
    },
  },
});
