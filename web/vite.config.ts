import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

export default defineConfig({
  plugins: [react()],
  server: {
    port: 5173,
    strictPort: true,
    // Keep the browser's Host header, because the API compares it with Origin.
    proxy: { '/api': { target: 'http://localhost:3001', changeOrigin: false } },
  },
});
