import { defineConfig, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import path from 'node:path';
import fs from 'node:fs';

const api = process.env.VITE_API_TARGET ?? 'http://localhost:8080';
// Absolute site URL for Open Graph tags (social previews need absolute image URLs).
process.env.VITE_SITE_URL ??= 'https://krida.socialsolicitor.tech';

/** Preloads the two fonts every page uses (hashed file names are only known after bundling). */
/**
 * Static hosting without an SPA fallback (e.g. a CloudPanel static site, whose default nginx rule is
 * `try_files $uri $uri/ =404`): write a copy of index.html into a folder per app route, so a hard
 * refresh of /join, /host/game?id=3, /tv?t=… still finds a file. Routes with ids/tokens use query strings.
 * 404.html (also a copy) is there for hosts that serve it for unknown paths.
 */
export const STATIC_ROUTES = [
  'join', 'recover', 'play',
  'admin', 'admin/login', 'admin/signup',
  'host', 'host/login', 'host/signup', 'host/game',
  'host/bingo', 'host/bingo/game', 'host/mafia', 'host/mafia/game',
  'host/npat', 'host/npat/game', 'host/ocho', 'host/ocho/game',
  'tv', 'mafia', 'mafia/join', 'mafia/play', 'mafia/tv',
  'npat/join', 'npat/play', 'ocho/join', 'ocho/play',
];
function staticRouteCopies(): Plugin {
  let outDir = 'dist';
  return {
    name: 'krida-static-route-copies',
    apply: 'build',
    configResolved(c) { outDir = path.resolve(c.root, c.build.outDir); },
    closeBundle() {
      const html = fs.readFileSync(path.join(outDir, 'index.html'));
      for (const r of STATIC_ROUTES) { fs.mkdirSync(path.join(outDir, r), { recursive: true }); fs.writeFileSync(path.join(outDir, r, 'index.html'), html); }
      fs.writeFileSync(path.join(outDir, '404.html'), html);
    },
  };
}

function preloadFonts(): Plugin {
  return {
    name: 'krida-preload-fonts',
    apply: 'build',
    transformIndexHtml: {
      order: 'post',
      handler(_html, ctx) {
        const files = Object.keys(ctx.bundle ?? {}).filter((f) => /(inter|fredoka)-latin-wght-normal-[\w-]+\.woff2$/.test(f));
        return files.map((f) => ({ tag: 'link', attrs: { rel: 'preload', href: `/${f}`, as: 'font', type: 'font/woff2', crossorigin: '' }, injectTo: 'head' as const }));
      },
    },
  };
}

export default defineConfig({
  plugins: [react(), tailwindcss(), preloadFonts(), staticRouteCopies()],
  resolve: { alias: { '@': path.resolve(__dirname, './src') } },
  server: {
    host: true,
    port: 5174,
    proxy: {
      '/api': { target: api, changeOrigin: false },
      '/socket.io': { target: api, ws: true, changeOrigin: false },
    },
  },
  build: {
    outDir: 'dist',
    sourcemap: false,
    target: 'es2022',
    cssCodeSplit: true,
    assetsInlineLimit: 2048,
    chunkSizeWarningLimit: 600,
    rolldownOptions: {
      output: {
        // React + router change rarely: their own long-cached chunk survives app deploys.
        advancedChunks: { groups: [{ name: 'react', test: /node_modules[\\/](react|react-dom|react-router|react-router-dom|scheduler)[\\/]/ }] },
      },
    },
  },
});
