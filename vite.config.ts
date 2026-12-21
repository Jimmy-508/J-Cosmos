import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { defineConfig, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';

const BASE_PATH = '/J-Cosmos/';

/**
 * Generates a versioned `dist/precache-manifest.json` and stamps the unique content hash
 * into `dist/sw.js` so GitHub Pages PWA deployments cache every hashed JS/CSS bundle,
 * self-hosted WOFF2 font, icon, and 2K astronomical texture cleanly without version conflicts.
 */
function jCosmosPwaPlugin(): Plugin {
  return {
    name: 'j-cosmos-pwa-precache',
    apply: 'build',
    closeBundle() {
      const distDir = path.resolve('dist');
      if (!fs.existsSync(distDir)) return;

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

            // Include hashed assets, fonts, icons, licenses, and 2K textures in essential offline cache (~11 MB)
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
      const version = `v${pkg.version ?? '1.3.0'}-${shortHash}`;

      fs.writeFileSync(
        path.join(distDir, 'precache-manifest.json'),
        JSON.stringify({ version, essential: Array.from(new Set(essential)), ultra }, null, 2),
      );

      const swPath = path.join(distDir, 'sw.js');
      if (fs.existsSync(swPath)) {
        const swContent = fs
          .readFileSync(swPath, 'utf8')
          .replace(/__JCOSMOS_BUILD_VERSION__/g, version);
        fs.writeFileSync(swPath, swContent);
      }

      console.log(
        `[j-cosmos-pwa] Generated precache-manifest.json (${version}, ${essential.length} essential + ${ultra.length} ultra assets)`,
      );
    },
  };
}

export default defineConfig({
  plugins: [react(), jCosmosPwaPlugin()],
  base: BASE_PATH,
  build: {
    target: 'es2022',
    sourcemap: false,
    rollupOptions: {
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
