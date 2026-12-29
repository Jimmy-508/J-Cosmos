import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { defineConfig, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';

type BuildTarget = 'web' | 'desktop' | 'screensaver';

const TARGET: BuildTarget =
  process.env.VITE_APP_TARGET === 'desktop'
    ? 'desktop'
    : process.env.VITE_APP_TARGET === 'screensaver'
      ? 'screensaver'
      : 'web';

const BASE_PATH = TARGET === 'web' ? '/J-Cosmos/' : './';
const OUT_DIR =
  TARGET === 'desktop'
    ? 'dist-desktop'
    : TARGET === 'screensaver'
      ? 'dist-screensaver'
      : 'dist';

/**
 * Generates a versioned `dist/precache-manifest.json` and stamps the unique content hash
 * into `dist/sw.js` for Web Edition (GitHub Pages PWA), OR finalizes clean offline local bundles
 * for Desktop Edition (`dist-desktop/`) and pure Screen Saver Edition (`dist-screensaver/`).
 */
function jCosmosTargetPlugin(): Plugin {
  return {
    name: 'j-cosmos-target-postprocess',
    apply: 'build',
    closeBundle() {
      const distDir = path.resolve(OUT_DIR);
      if (!fs.existsSync(distDir)) return;

      if (TARGET === 'desktop' || TARGET === 'screensaver') {
        // Remove Web-only PWA Service Worker & manifest files from native offline bundles
        for (const webOnly of ['sw.js', 'manifest.webmanifest']) {
          const p = path.join(distDir, webOnly);
          if (fs.existsSync(p)) fs.unlinkSync(p);
        }
        // For Screen Saver target, promote screensaver.html -> index.html cleanly
        if (TARGET === 'screensaver') {
          const scrHtml = path.join(distDir, 'screensaver.html');
          const idxHtml = path.join(distDir, 'index.html');
          if (fs.existsSync(scrHtml)) {
            fs.renameSync(scrHtml, idxHtml);
          }
        }
        console.log(`[j-cosmos] Built offline native bundle (${TARGET}) -> ${OUT_DIR}/`);
        return;
      }

      // Web Edition: generate PWA precache manifest & versioned Service Worker
      const essential: string[] = [BASE_PATH, `${BASE_PATH}index.html`, `${BASE_PATH}manifest.webmanifest`];
      const ultra: string[] = [];
      const hash = crypto.createHash('sha256');

      const walk = (dir: string) => {
        for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
          const full = path.join(dir, entry.name);
          if (entry.isDirectory()) {
            walk(full);
          } else {
            const rel = path.relative(distDir, full).replace(/\\/g, '/');
            if (rel === 'sw.js' || rel === 'precache-manifest.json') continue;
            const url = `${BASE_PATH}${rel}`;

            if (rel.startsWith('textures/8k_')) {
              ultra.push(url);
            } else {
              essential.push(url);
              if (rel.startsWith('assets/') || rel === 'index.html') {
                hash.update(rel);
                hash.update(fs.readFileSync(full));
              }
            }
          }
        }
      };

      walk(distDir);
      const shortHash = hash.digest('hex').slice(0, 10);
      const pkg = JSON.parse(fs.readFileSync(path.resolve('package.json'), 'utf8')) as { version?: string };
      // Display version: human-readable only (e.g. "v2.0.2") — the only version string
      // ever shown in the UI or written to user-facing files.
      const displayVersion = `v${pkg.version ?? '2.0.0'}`;
      // Build version: internal cache-busting token for the SW CACHE_NAME only.
      // Never reported to the UI.
      const buildVersion = `${displayVersion}-${shortHash}`;

      fs.writeFileSync(
        path.join(distDir, 'precache-manifest.json'),
        JSON.stringify({ version: displayVersion, essential: Array.from(new Set(essential)), ultra }, null, 2),
      );

      const swPath = path.join(distDir, 'sw.js');
      if (fs.existsSync(swPath)) {
        const swContent = fs
          .readFileSync(swPath, 'utf8')
          .replace(/__JCOSMOS_BUILD_VERSION__/g, buildVersion)
          .replace(/__JCOSMOS_DISPLAY_VERSION__/g, displayVersion);
        fs.writeFileSync(swPath, swContent);
      }

      console.log(
        `[j-cosmos-pwa] Generated precache-manifest.json (${displayVersion}, build ${buildVersion}, ${essential.length} essential + ${ultra.length} ultra assets)`,
      );
    },
  };
}

export default defineConfig({
  plugins: [react(), jCosmosTargetPlugin()],
  base: BASE_PATH,
  define: {
    'import.meta.env.VITE_APP_TARGET': JSON.stringify(TARGET),
  },
  build: {
    outDir: OUT_DIR,
    target: 'es2022',
    sourcemap: false,
    rollupOptions: {
      input:
        TARGET === 'screensaver'
          ? path.resolve('screensaver.html')
          : TARGET === 'web'
            ? { main: path.resolve('index.html'), embed: path.resolve('embed.html') }
            : path.resolve('index.html'),
      output: {
        manualChunks: {
          three: ['three'],
          astronomy: ['astronomy-engine'],
          react: ['react', 'react-dom'],
        },
      },
    },
  },
  server: {
    port: 5173,
    host: '127.0.0.1',
  },
});
