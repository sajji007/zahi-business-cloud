import react from '@vitejs/plugin-react'; import { defineConfig } from 'vite';
export default defineConfig({ plugins: [react()], build: { outDir: '../dist/web', emptyOutDir: true, assetsInlineLimit: 0 }, server: { proxy: { '/api': 'http://localhost:8080', '/v1': 'http://localhost:8080' } } });
