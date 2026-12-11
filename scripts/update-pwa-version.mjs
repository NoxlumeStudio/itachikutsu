#!/usr/bin/env node
/**
 * Automatically scans all game code and assets, computes a deterministic
 * content-hash APP_VERSION, and updates sw.js and pwa-version.json.
 * Run via `npm run pwa:update` or `npm run build` before publishing updates.
 */

import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT = path.resolve(__dirname, '..');

const CORE_FILES = [
  'index.html',
  'desktop-game.html',
  'whole-canvas.js',
  'whole-canvas-touch.js',
  'pwa-manager.js',
  'game-v3.js',
  'game-audio.js',
  'opening-full.css',
  'scene-overlay.css',
  'manifest.webmanifest',
  'icon.svg',
  'icons/icon-192.png',
  'icons/icon-512.png',
  'icons/icon-maskable-512.png',
  'icons/apple-touch-icon.png',
  'assets/itachikutsu-city-map-v3.webp',
  'assets/itachikutsu-prologue-alley-v2.webp',
];

function walkFiles(dirRel) {
  const abs = path.join(ROOT, dirRel);
  if (!fs.existsSync(abs)) return [];
  const results = [];
  for (const entry of fs.readdirSync(abs, { withFileTypes: true })) {
    if (entry.name.startsWith('.')) continue;
    const rel = path.posix.join(dirRel, entry.name);
    if (entry.isDirectory()) {
      results.push(...walkFiles(rel));
    } else if (entry.isFile()) {
      results.push(rel);
    }
  }
  return results;
}

const existingCore = CORE_FILES.filter((rel) => fs.existsSync(path.join(ROOT, rel)));
const coreSet = new Set(existingCore);

const allMedia = walkFiles('assets')
  .filter((rel) => !coreSet.has(rel))
  .map((rel) => ({
    rel,
    size: fs.statSync(path.join(ROOT, rel)).size,
  }))
  // Cache lightweight visual assets first so gameplay images are ready offline quickly
  .sort((a, b) => a.size - b.size || a.rel.localeCompare(b.rel))
  .map((item) => item.rel);

const hash = crypto.createHash('sha256');
for (const rel of [...existingCore, ...allMedia]) {
  const data = fs.readFileSync(path.join(ROOT, rel));
  hash.update(rel);
  hash.update('\0');
  hash.update(data);
  hash.update('\0');
}

const version = 'v-' + hash.digest('hex').slice(0, 12);
const coreEntries = ['./', ...existingCore.map((rel) => './' + rel)];
const mediaEntries = allMedia.map((rel) => './' + rel);

const swPath = path.join(ROOT, 'sw.js');
const swSource = fs.readFileSync(swPath, 'utf8');

const block = [
  '/* PWA_MANIFEST_START */',
  `const APP_VERSION = '${version}';`,
  'const CORE_ASSETS = [',
  ...coreEntries.map((u) => `  '${u}',`),
  '];',
  'const MEDIA_ASSETS = [',
  ...mediaEntries.map((u) => `  '${u}',`),
  '];',
  '/* PWA_MANIFEST_END */',
].join('\n');

const replaced = swSource.replace(
  /\/\* PWA_MANIFEST_START \*\/[\s\S]*?\/\* PWA_MANIFEST_END \*\//,
  block
);

if (replaced === swSource && !swSource.includes(version)) {
  throw new Error('Could not locate PWA_MANIFEST_START / PWA_MANIFEST_END markers in sw.js');
}

fs.writeFileSync(swPath, replaced, 'utf8');

const meta = {
  appId: 'itachikutsu-chiya',
  version,
  coreAssets: coreEntries.length,
  mediaAssets: mediaEntries.length,
};
fs.writeFileSync(path.join(ROOT, 'pwa-version.json'), JSON.stringify(meta, null, 2) + '\n', 'utf8');

console.log(
  `[PWA] Updated sw.js & pwa-version.json -> ${version} (core: ${coreEntries.length}, media: ${mediaEntries.length})`
);
