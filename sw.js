/* Itachikutsu PWA Service Worker
   - Scoped strictly to this game's directory (GitHub Pages subdirectory-safe)
   - Never deletes caches or storage belonging to other games on the same origin
   - Atomic core precaching + progressive media caching + HTTP Range (206) audio support
   - Safe update activation: waits for SKIP_WAITING so active gameplay is never interrupted */
'use strict';

/* PWA_MANIFEST_START */
const APP_VERSION = 'v-cdc203d38db5';
const CORE_ASSETS = [
  './',
  './index.html',
  './desktop-game.html',
  './whole-canvas.js',
  './whole-canvas-touch.js',
  './pwa-manager.js',
  './game-v3.js',
  './game-audio.js',
  './opening-full.css',
  './scene-overlay.css',
  './manifest.webmanifest',
  './icon.svg',
  './icons/icon-192.png',
  './icons/icon-512.png',
  './icons/icon-maskable-512.png',
  './icons/apple-touch-icon.png',
  './assets/itachikutsu-city-map-v3.webp',
  './assets/itachikutsu-prologue-alley-v2.webp',
];
const MEDIA_ASSETS = [
  './assets/clinic_leg_finished.webp',
  './assets/otatsu_prosthetic_finger_tip.webp',
  './assets/clinic_leg_shin.webp',
  './assets/kamashita_synthetic_hand_front_young_v2.webp',
  './assets/otatsu-shop-interior-v3.webp',
  './assets/kamashita_synthetic_hand_back_young_v2.webp',
  './assets/ending-a-disassembly.webp',
  './assets/otatsu-parcel-bag.webp',
  './assets/miko-snack-interior-v2.webp',
  './assets/clinic_leg_thigh.webp',
  './assets/masaru-stall-interior.webp',
  './assets/ending-b-ramen.webp',
  './assets/otatsu_prosthetic_finger_base.webp',
  './assets/miko-character-v2.webp',
  './assets/akari-character.webp',
  './assets/otatsu_register_drawer_open.webp',
  './assets/akari-park-interior-v2.webp',
  './assets/clinic_leg_after.webp',
  './assets/yabu-clinic-interior.webp',
  './assets/kamashita_warehouse_sterilization_case_diverse_parts_depth_v3.webp',
  './assets/clinic_leg_knee.webp',
  './assets/clinic_leg_before.webp',
  './assets/clinic_leg_foot.webp',
  './assets/otatsu_dagashiya_original_portrait_style_v2.webp',
  './assets/kamashita_medical_case_open_young_hand_v2.webp',
  './assets/otatsu_candy_wrapped_teal.webp',
  './assets/rena-lyrics-still.webp',
  './assets/kamoshita-character.webp',
  './assets/otatsu-character.webp',
  './assets/masaru-character.webp',
  './assets/kamashita_medical_case_closed.webp',
  './assets/yabu-character.webp',
  './assets/masaru_radio_d_cell_battery.webp',
  './assets/clinic_prosthetic_eye_closeup.webp',
  './assets/otatsu_register_drawer_contents.webp',
  './assets/masaru_radio_tuning_knob.webp',
  './assets/masaru_radio_body.webp',
  './assets/otatsu_candy_unwrapped_flat_paper.webp',
  './assets/001_showa_kayou_instrumental.mp3',
  './assets/002_80s_citypop_instrumental.mp3',
  './assets/003_enka_instrumental.mp3',
  './assets/kamashita_delivery_back.png',
  './assets/kamashita_delivery_front.png',
  './assets/otatsu_register_keypad_closeup.png',
  './assets/shiratsuyu_karaoke_control_panel.png',
  './assets/clinic_leg_board.png',
  './assets/rena-garasu-no-yoru.mp3',
  './assets/itachikutsu-ame-no-sukima-loop.wav',
];
/* PWA_MANIFEST_END */

const CACHE_PREFIX = 'itachikutsu-chiya-';
const CORE_CACHE = CACHE_PREFIX + 'core-' + APP_VERSION;
const MEDIA_CACHE = CACHE_PREFIX + 'media-' + APP_VERSION;

let mediaPrecaching = false;

function isWithinScope(url) {
  const scope = new URL(self.registration.scope);
  return url.origin === scope.origin && url.pathname.startsWith(scope.pathname);
}

function isNetworkOnlyPath(pathname) {
  return pathname.endsWith('/sw.js') || pathname.endsWith('/pwa-version.json');
}

function toScopedUrl(relativePath) {
  return new URL(relativePath, self.registration.scope).href;
}

async function broadcast(message) {
  const clients = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
  for (const client of clients) {
    try {
      client.postMessage(message);
    } catch {
      // Ignore disconnected client errors.
    }
  }
}

async function handleRangeRequest(request, cachedResponse) {
  const rangeHeader = request.headers.get('range');
  if (!rangeHeader || !cachedResponse) return cachedResponse;

  try {
    const buf = await cachedResponse.arrayBuffer();
    const total = buf.byteLength;
    const match = /bytes=(\d*)-(\d*)/i.exec(rangeHeader);
    if (!match) return cachedResponse;

    let start = match[1] ? parseInt(match[1], 10) : 0;
    let end = match[2] ? parseInt(match[2], 10) : total - 1;
    if (Number.isNaN(start)) start = 0;
    if (Number.isNaN(end) || end >= total) end = total - 1;

    if (start > end || start >= total) {
      return new Response(null, {
        status: 416,
        statusText: 'Range Not Satisfiable',
        headers: { 'Content-Range': 'bytes */' + total },
      });
    }

    const slice = buf.slice(start, end + 1);
    const headers = new Headers(cachedResponse.headers);
    headers.set('Content-Range', 'bytes ' + start + '-' + end + '/' + total);
    headers.set('Content-Length', String(slice.byteLength));
    headers.set('Accept-Ranges', 'bytes');

    return new Response(slice, {
      status: 206,
      statusText: 'Partial Content',
      headers,
    });
  } catch {
    return cachedResponse;
  }
}

async function precacheMediaProgressively() {
  if (mediaPrecaching || !MEDIA_ASSETS.length) return;
  mediaPrecaching = true;

  let quotaLimited = false;
  let cachedCount = 0;
  const total = MEDIA_ASSETS.length;

  try {
    const cache = await caches.open(MEDIA_CACHE);
    const missing = [];

    for (const rel of MEDIA_ASSETS) {
      const url = toScopedUrl(rel);
      const hit = await cache.match(url, { ignoreSearch: true });
      if (hit) cachedCount++;
      else missing.push(url);
    }

    await broadcast({
      type: 'MEDIA_CACHE_PROGRESS',
      version: APP_VERSION,
      cached: cachedCount,
      total,
      done: missing.length === 0,
      quotaLimited: false,
    });

    const BATCH_SIZE = 2;
    for (let i = 0; i < missing.length; i += BATCH_SIZE) {
      if (quotaLimited) break;
      const batch = missing.slice(i, i + BATCH_SIZE);
      await Promise.all(
        batch.map(async (url) => {
          try {
            const resp = await fetch(url, { cache: 'no-cache' });
            if (resp && resp.ok && resp.status === 200) {
              await cache.put(url, resp);
              cachedCount++;
            }
          } catch (err) {
            if (err && (err.name === 'QuotaExceededError' || err.code === 22)) {
              quotaLimited = true;
            }
          }
        })
      );

      await broadcast({
        type: 'MEDIA_CACHE_PROGRESS',
        version: APP_VERSION,
        cached: cachedCount,
        total,
        done: cachedCount >= total || quotaLimited,
        quotaLimited,
      });
    }
  } catch {
    // Non-fatal: online playback and runtime caching continue normally.
  } finally {
    mediaPrecaching = false;
  }
}

self.addEventListener('install', (event) => {
  event.waitUntil(
    (async () => {
      const cache = await caches.open(CORE_CACHE);
      for (const rel of CORE_ASSETS) {
        const url = toScopedUrl(rel);
        const resp = await fetch(url, { cache: 'reload' });
        if (!resp || !resp.ok) {
          throw new Error('Failed to precache core asset: ' + rel);
        }
        await cache.put(url, resp);
      }
    })()
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    (async () => {
      // Strictly clean ONLY old caches belonging to this game.
      const keys = await caches.keys();
      await Promise.all(
        keys
          .filter((key) => key.startsWith(CACHE_PREFIX) && key !== CORE_CACHE && key !== MEDIA_CACHE)
          .map((key) => caches.delete(key))
      );
      await self.clients.claim();
      await broadcast({ type: 'SW_ACTIVATED', version: APP_VERSION });
    })()
  );
});

self.addEventListener('message', (event) => {
  const data = event.data;
  if (!data || typeof data !== 'object') return;
  if (data.type === 'SKIP_WAITING') {
    self.skipWaiting();
  } else if (data.type === 'PRECACHE_MEDIA') {
    event.waitUntil(precacheMediaProgressively());
  } else if (data.type === 'GET_VERSION') {
    event.source?.postMessage?.({ type: 'SW_VERSION', version: APP_VERSION });
  }
});

self.addEventListener('fetch', (event) => {
  const request = event.request;
  if (request.method !== 'GET') return;

  const url = new URL(request.url);
  if (!isWithinScope(url)) return;
  if (isNetworkOnlyPath(url.pathname)) return;

  const isNavigation = request.mode === 'navigate';
  const isMedia = /\.(webp|png|jpe?g|gif|svg|mp3|wav|ogg|m4a)$/i.test(url.pathname);
  const hasRange = request.headers.has('range');

  event.respondWith(
    (async () => {
      // 1. Check versioned core & media caches first (ignoring ?v= cache-busters inside our versioned bucket)
      const coreCache = await caches.open(CORE_CACHE);
      let cached = await coreCache.match(request, { ignoreSearch: true });
      if (!cached && isMedia) {
        const mediaCache = await caches.open(MEDIA_CACHE);
        cached = await mediaCache.match(request, { ignoreSearch: true });
      }

      if (cached) {
        return hasRange ? handleRangeRequest(request, cached) : cached;
      }

      // 2. Fallback to network and store media in the versioned media cache
      try {
        const networkResp = await fetch(request);
        if (networkResp && networkResp.ok && networkResp.status === 200 && isMedia && !hasRange) {
          const mediaCache = await caches.open(MEDIA_CACHE);
          mediaCache.put(url.origin + url.pathname, networkResp.clone()).catch(() => {});
        }
        return networkResp;
      } catch {
        // 3. Offline navigation fallback to cached index.html
        if (isNavigation) {
          const fallback = await coreCache.match(toScopedUrl('./index.html'), { ignoreSearch: true });
          if (fallback) return fallback;
        }
        return new Response('Offline', { status: 503, statusText: 'Offline' });
      }
    })()
  );
});
