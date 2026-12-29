import { createReadStream, readdirSync, readFileSync, statSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import react from '@vitejs/plugin-react';
import { defineConfig, type Plugin } from 'vite';

/** Serves the extra files that some PDFs need: Asian text, standard fonts, and the pictures in scans. */
function pdfFiles(): Plugin {
  const root = path.dirname(createRequire(import.meta.url).resolve('pdfjs-dist/package.json'));
  const files = new Set(['cmaps', 'standard_fonts', 'wasm', 'iccs'].flatMap((dir) => readdirSync(path.join(root, dir)).map((name) => `${dir}/${name}`)));
  return {
    name: 'pdf-files',
    configureServer(server) {
      server.middlewares.use('/pdfjs', (req, res, next) => {
        const name = (req.url ?? '').slice(1).split('?')[0];
        if (!files.has(name)) return next();
        res.setHeader('Content-Type', name.endsWith('.js') ? 'text/javascript' : name.endsWith('.wasm') ? 'application/wasm' : 'application/octet-stream');
        res.setHeader('Content-Length', statSync(path.join(root, name)).size);
        createReadStream(path.join(root, name)).pipe(res);
      });
    },
    generateBundle() {
      for (const name of files) this.emitFile({ type: 'asset', fileName: `pdfjs/${name}`, source: readFileSync(path.join(root, name)) });
    },
  };
}

export default defineConfig({
  plugins: [react(), pdfFiles()],
  server: {
    port: 5173,
    strictPort: true,
    // Keep the browser's Host header, because the API compares it with Origin.
    proxy: { '/api': { target: 'http://localhost:3001', changeOrigin: false } },
  },
});
