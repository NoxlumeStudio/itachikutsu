/* Two fingers transform the whole desktop canvas, not an individual game image.
   Single-finger clicks and game drags retain the original handlers.
   Also reports read-only screen mode and mounts a non-overlapping fullscreen
   toggle inside the existing in-game navigation rail. */
(() => {
  if (window.parent === window) return;

  let active = false;
  let start = null;
  let blockedUntil = 0;
  let locked = false;
  let lastMode = '';
  let isFullscreen = false;
  const points = new Map();

  const send = (data) => {
    try {
      window.parent.postMessage(data, location.origin);
    } catch {
      // Ignore parent messaging failures.
    }
  };

  function injectUnifiedCanvasStyles() {
    if (document.getElementById('unified-canvas-rail-style')) return;
    const style = document.createElement('style');
    style.id = 'unified-canvas-rail-style';
    style.textContent = [
      '/* Keep the 1280x720 title screen neatly framed with zero inner scrollbar. */',
      '.overlay.title-screen{padding-block:24px!important;align-items:center!important}',
      '.overlay.title-screen .panel{min-height:calc(100dvh - 48px)!important}',
      '.title-layout{padding:20px 0 42px!important}',
      '/* Make the menu brand logo clearly clickable to return to Title. */',
      'body .app .topbar .brand{cursor:pointer;transition:color .16s ease,background .16s ease,border-color .16s ease}',
      'body .app .topbar .brand:hover,body .app .topbar .brand:focus-visible{color:#fff6e8;background:#e6be8a1a;border-bottom-color:#e6be8a88}',
      'body .app .topbar .brand:focus-visible{outline:2px solid #f5cf93;outline-offset:2px}',
      '/* In-game fullscreen toggle pinned prominently at the top of the right rail (consistent top-right spot, zero text overlap). */',
      'body .app .topbar .actions .rail-fs-btn{display:flex;flex-direction:column;align-items:center;justify-content:center;gap:4px;min-height:54px;margin:0 0 8px!important;padding:8px 5px!important;border:1.5px solid #e6be8a!important;border-radius:4px;background:linear-gradient(145deg,#6c3a30,#241920 58%,#131924 100%)!important;color:#fff7eb!important;box-shadow:0 4px 14px #0008,inset 0 1px 0 #ffebc930!important;text-align:center;white-space:normal;clip-path:none!important}',
      'body .app .topbar .actions .rail-fs-btn:hover,body .app .topbar .actions .rail-fs-btn:focus-visible{background:linear-gradient(145deg,#8d4b3d,#342129 60%,#192231 100%)!important;border-color:#fae1b6!important;color:#fff!important}',
      'body .app .topbar .actions .rail-fs-btn[aria-pressed="true"]{border-color:#bfe3dc!important;background:linear-gradient(145deg,#1f3c47,#111d27 76%)!important}',
      'body .app .topbar .actions .rail-fs-btn .nav-icon{width:22px;height:22px;color:#ffe2b3;border-color:#e6be8a77;background:#1a1317aa}',
      'body .app .topbar .actions .rail-fs-btn[aria-pressed="true"] .nav-icon{color:#d3f2ec;border-color:#bfe3dc77}',
      'body .app .topbar .actions .rail-fs-btn .nav-icon svg{width:14px;height:14px;stroke-width:2.3}',
      'body .app .topbar .actions .rail-fs-btn .rail-fs-exit{display:none}',
      'body .app .topbar .actions .rail-fs-btn[aria-pressed="true"] .rail-fs-enter{display:none}',
      'body .app .topbar .actions .rail-fs-btn[aria-pressed="true"] .rail-fs-exit{display:block}',
      'body .app .topbar .actions .rail-fs-btn .rail-fs-label{font:700 10px/1.15 "Hiragino Kaku Gothic ProN","Yu Gothic",system-ui,sans-serif;letter-spacing:.05em;text-shadow:0 1px 2px #000}',
      '/* Smartphone PWA hides the fullscreen toggle and collapses its rail slot cleanly. */',
      'html[data-smartphone-pwa="true"] body .app .topbar .actions .rail-fs-btn{display:none!important}'
    ].join('');
    (document.head || document.documentElement).appendChild(style);
  }

  function syncRailButton() {
    const btn = document.getElementById('railFullscreenBtn');
    if (!btn) return;
    btn.setAttribute('aria-pressed', isFullscreen ? 'true' : 'false');
    btn.setAttribute('aria-label', isFullscreen ? '全画面表示を解除' : '全画面表示に切り替え');
    const label = btn.querySelector('.rail-fs-label');
    if (label) label.textContent = isFullscreen ? 'EXIT FULLSCREEN' : 'FULLSCREEN';
  }

  function mountRailFullscreenButton() {
    const actions = document.querySelector('.topbar .actions');
    if (!actions) return;
    let btn = document.getElementById('railFullscreenBtn');
    if (!btn) {
      btn = document.createElement('button');
      btn.type = 'button';
      btn.id = 'railFullscreenBtn';
      btn.className = 'smallbtn rail-fs-btn';
      btn.setAttribute('aria-pressed', 'false');
      btn.setAttribute('aria-label', '全画面表示に切り替え');
      btn.innerHTML =
        '<span class="nav-icon" aria-hidden="true">' +
        '<svg class="rail-fs-enter" viewBox="0 0 24 24"><path d="M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5M4 4l6 6M20 4l-6 6M4 20l6-6M20 20l-6-6"/></svg>' +
        '<svg class="rail-fs-exit" viewBox="0 0 24 24"><path d="M9 4v5H4M15 4v5h5M9 20v-5H4M15 20v-5h5M3 3l6 6M21 3l-6 6M3 21l6-6M21 21l-6-6"/></svg>' +
        '</span>' +
        '<span class="rail-fs-label">FULLSCREEN</span>';
      btn.addEventListener('click', () => {
        try {
          if (typeof window.parent.__itachikutsuToggleFullscreen === 'function') {
            window.parent.__itachikutsuToggleFullscreen();
            return;
          }
        } catch {
          // Fallback to postMessage if direct access is unavailable.
        }
        send({ type: 'itachikutsu-toggle-fullscreen' });
      });
    }
    // Keep it right at the top of the right rail (directly under the logo),
    // matching the title screen's top-right spatial anchor with zero overlap on gameplay text.
    if (actions.firstChild !== btn) {
      actions.insertBefore(btn, actions.firstChild);
    }
    syncRailButton();
  }

  function reportScreenMode() {
    const overlay = document.getElementById('overlay');
    const scene = document.getElementById('scene');
    const isTitle = Boolean(
      overlay &&
      overlay.classList.contains('title-screen') &&
      !overlay.classList.contains('hidden')
    );
    const isPrologue = Boolean(!isTitle && scene && scene.classList.contains('prologue'));
    const mode = isTitle ? 'title' : isPrologue ? 'prologue' : 'game';
    if (mode !== lastMode) {
      lastMode = mode;
      send({ type: 'itachikutsu-screen-state', mode });
    }
  }

  function initObservers() {
    injectUnifiedCanvasStyles();
    mountRailFullscreenButton();
    reportScreenMode();
    if (typeof MutationObserver !== 'function') return;
    const observer = new MutationObserver(reportScreenMode);
    const overlay = document.getElementById('overlay');
    const scene = document.getElementById('scene');
    if (overlay) observer.observe(overlay, { attributes: true, attributeFilter: ['class'] });
    if (scene) observer.observe(scene, { attributes: true, attributeFilter: ['class'] });
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', initObservers, { once: true });
  } else {
    initObservers();
  }
  window.addEventListener('load', () => {
    // Re-append after game-v3.js finishes adding #readingSettingsBtn.
    mountRailFullscreenButton();
    reportScreenMode();
  });

  window.addEventListener('message', (e) => {
    if (e.source !== window.parent || e.origin !== location.origin) return;
    const d = e.data;
    if (!d || typeof d !== 'object') return;
    if (d.type === 'itachikutsu-fullscreen-state') {
      isFullscreen = d.fullscreen === true;
      syncRailButton();
      return;
    }
    if (d.type === 'itachikutsu-smartphone-pwa') {
      document.documentElement.setAttribute('data-smartphone-pwa', d.active === true ? 'true' : 'false');
      return;
    }
    if (d.type !== 'whole-canvas-mode') return;
    active = d.active === true;
    document.documentElement.toggleAttribute('data-whole-canvas-phone', active);
    if (!active) {
      points.clear();
      start = null;
      locked = false;
    }
    reportScreenMode();
  });

  const pair = () => {
    const a = [...points.values()];
    return {
      distance: Math.hypot(a[0].sx - a[1].sx, a[0].sy - a[1].sy),
      sx: (a[0].sx + a[1].sx) / 2,
      sy: (a[0].sy + a[1].sy) / 2,
      x: (a[0].x + a[1].x) / 2,
      y: (a[0].y + a[1].y) / 2,
    };
  };

  const point = (e) => ({ sx: e.screenX, sy: e.screenY, x: e.clientX, y: e.clientY, target: e.target });

  window.addEventListener('pointerdown', (e) => {
    if (!active || e.pointerType !== 'touch') return;
    points.set(e.pointerId, point(e));
    if (points.size === 2) {
      start = pair();
      locked = true;
      blockedUntil = performance.now() + 600;
      send({ type: 'whole-canvas-pinch-start', x: start.x, y: start.y });
      for (const [id, p] of points) {
        if (id !== e.pointerId) {
          p.target.dispatchEvent(new PointerEvent('pointercancel', { bubbles: true, pointerId: id, pointerType: 'touch' }));
        }
      }
      e.stopImmediatePropagation();
    }
  }, { capture: true });

  window.addEventListener('pointermove', (e) => {
    if (!active || e.pointerType !== 'touch' || !points.has(e.pointerId)) return;
    points.set(e.pointerId, point(e));
    if (locked) {
      e.stopImmediatePropagation();
      if (start && points.size === 2) {
        const p = pair();
        send({
          type: 'whole-canvas-pinch',
          ratio: p.distance / Math.max(1, start.distance),
          dx: p.sx - start.sx,
          dy: p.sy - start.sy,
        });
      }
    }
  }, { capture: true });

  const finish = (e) => {
    if (!active || e.pointerType !== 'touch') return;
    if (e.type === 'pointercancel' && !e.isTrusted) return;
    points.delete(e.pointerId);
    if (locked) {
      e.stopImmediatePropagation();
      blockedUntil = performance.now() + 500;
      if (points.size === 0) {
        start = null;
        locked = false;
        send({ type: 'whole-canvas-pinch-end' });
      }
    }
  };

  window.addEventListener('pointerup', finish, true);
  window.addEventListener('pointercancel', finish, true);
  window.addEventListener('touchmove', (e) => {
    if (active && locked) e.preventDefault();
  }, { capture: true, passive: false });
  window.addEventListener('click', (e) => {
    if (active && performance.now() < blockedUntil) {
      e.preventDefault();
      e.stopImmediatePropagation();
    }
  }, true);
})();
