import { execSync } from 'node:child_process';

const target = process.argv[2] || 'web';
const env = { ...process.env, VITE_APP_TARGET: target };
execSync('npx tsc --noEmit', { stdio: 'inherit', env });
execSync('npx vite build', { stdio: 'inherit', env });
