import { cpSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';

const target = process.argv[2]; // 'chrome' | 'firefox'
if (!['chrome', 'firefox'].includes(target)) {
  console.error('Usage: node build.mjs <chrome|firefox>');
  process.exit(1);
}

// 1) Build bundle
const { spawnSync } = await import('node:child_process');
const res = spawnSync('npx', ['vite', 'build'], { stdio: 'inherit' });
if (res.status !== 0) process.exit(res.status);

// 2) Copy manifest
mkdirSync('dist', { recursive: true });
const manifestSrc = resolve('manifests', `manifest.${target}.json`);
const manifestDst = resolve('dist', 'manifest.json');
cpSync(manifestSrc, manifestDst);

// 3) Ensure viewer.html points at the built file path (already served from /dist)
cpSync(resolve('public', 'viewer.html'), resolve('dist', 'viewer.html'));

// 4) Copy chains directory
cpSync(resolve('chains'), resolve('dist', 'chains'), { recursive: true });

// 5) Done
console.log(`\nBuilt for ${target}. Load ./dist as an unpacked extension.`);
