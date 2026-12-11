/* Unified 16:9 viewport scaling & Fullscreen controller.
   Supports PC, tablet, smartphone browser, and smartphone PWA display modes.
   No game logic, balance, or save state is accessed or modified. */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else api.mount(root);
})(typeof window !== 'undefined' ? window : this, () => {
  'use strict';

  // 1280x720 (16:9) baseline preserves the full desktop layout while keeping
  // all dialogue, labels, and button text comfortably legible on every screen.
  const design = { width: 1280, height: 720 };

  const eligible = (v) =>
    Boolean(
      v.coarse &&
      Math.min(v.screenWidth, v.screenHeight) <= 600 &&
      Math.max(v.screenWidth, v.screenHeight) <= 1400
    );

  function geometry(width, height, zoom = 1) {
    const safeW = Math.max(1, width);
    const safeH = Math.max(1, height);
    const fit = Math.min(safeW / design.width, safeH / design.height);
    const scale = fit * zoom;
    const w = design.width * scale;
    const h = design.height * scale;
    return {
      fit,
      scale,
      width: w,
      height: h,
      left: Math.max(0, (safeW - w) / 2),
      top: Math.max(0, (safeH - h) / 2),
      surfaceWidth: Math.max(safeW, w),
      surfaceHeight: Math.max(safeH, h),
    };
  }

  function getFullscreenElement(doc) {
    return (
      doc.fullscreenElement ||
      doc.webkitFullscreenElement ||
      doc.mozFullScreenElement ||
      doc.msFullscreenElement ||
      null
    );
  }

  function isFullscreenSupported(doc) {
    const el = doc.documentElement;
    const enabled =
      doc.fullscreenEnabled !== undefined
        ? doc.fullscreenEnabled
        : doc.webkitFullscreenEnabled !== undefined
          ? doc.webkitFullscreenEnabled
          : doc.mozFullScreenEnabled !== undefined
            ? doc.mozFullScreenEnabled
            : doc.msFullscreenEnabled !== undefined
              ? doc.msFullscreenEnabled
              : false;
    const hasMethod = Boolean(
      el &&
      (el.requestFullscreen ||
        el.webkitRequestFullscreen ||
        el.mozRequestFullScreen ||
        el.msRequestFullscreen)
    );
    return Boolean(enabled && hasMethod);
  }

  function detectIOS(win) {
    const nav = win.navigator || {};
    const ua = nav.userAgent || '';
    const platform = nav.platform || '';
    return /iPad|iPhone|iPod/.test(ua) || (platform === 'MacIntel' && (nav.maxTouchPoints || 0) > 1);
  }

  function isStandaloneApp(win) {
    const standaloneMql = win.matchMedia ? win.matchMedia('(display-mode: standalone)') : null;
    const fullscreenMql = win.matchMedia ? win.matchMedia('(display-mode: fullscreen)') : null;
    return Boolean(
      (standaloneMql && standaloneMql.matches) ||
      (fullscreenMql && fullscreenMql.matches) ||
      (win.navigator && win.navigator.standalone === true)
    );
  }

  function detectSmartphone(win, vw, vh) {
    const isCoarse = win.matchMedia ? win.matchMedia('(pointer: coarse)').matches : false;
    const isTouch = isCoarse || (win.navigator && (win.navigator.maxTouchPoints || 0) > 0);
    const sw = win.screen ? win.screen.width : vw;
    const sh = win.screen ? win.screen.height : vh;
    const minDim = Math.min(sw || vw, sh || vh);
    return Boolean(isTouch && minDim <= 600);
  }

  function tryLockLandscape(win) {
    try {
      const orientation = win.screen && win.screen.orientation;
      if (orientation && typeof orientation.lock === 'function') {
        const p = orientation.lock('landscape');
        if (p && typeof p.catch === 'function') p.catch(() => {});
      }
    } catch {
      // Orientation lock is unsupported on iOS and some desktop browsers; ignore safely.
    }
  }

  function readSafeInsets(win, probe) {
    if (!probe || !win.getComputedStyle) return { top: 0, right: 0, bottom: 0, left: 0 };
    const cs = win.getComputedStyle(probe);
    const num = (v) => {
      const n = parseFloat(v);
      return Number.isFinite(n) && n > 0 ? n : 0;
    };
    return {
      top: num(cs.paddingTop),
      right: num(cs.paddingRight),
      bottom: num(cs.paddingBottom),
      left: num(cs.paddingLeft),
    };
  }

  function mount(win) {
    const doc = win.document;
    const frame = doc.getElementById('game-frame');
    const viewport = doc.getElementById('canvas-viewport');
    const surface = doc.getElementById('canvas-surface');
    const holder = doc.getElementById('canvas-holder');
    const tools = doc.getElementById('canvas-tools');
    const ratioEl = doc.getElementById('canvas-ratio');
    const probe = doc.getElementById('safe-area-probe');
    const fsDock = doc.getElementById('fullscreen-dock');
    const fsBtn = doc.getElementById('fullscreen-btn');
    const fsLabel = doc.getElementById('fullscreen-label');
    const rotateGuide = doc.getElementById('rotate-guide');
    const rotateTitle = doc.getElementById('rotate-title');
    const rotateDesc = doc.getElementById('rotate-desc');
    const rotateDismiss = doc.getElementById('rotate-dismiss');
    const guideBackdrop = doc.getElementById('fs-guide-backdrop');
    const guideClose = doc.getElementById('fs-guide-close');
    const toastEl = doc.getElementById('fs-toast');

    let zoom = 1;
    let g = null;
    let pinchActive = false;
    let smartphonePWA = false;
    let gesture = null;
    let raf = 0;
    let screenMode = 'title';
    let portraitDismissed = false;
    let lastPortrait = false;
    let toastTimer = 0;

    const query = new URLSearchParams(win.location.search);
    const preview = query.get('canvas-preview');
    const previewSize = /^(667x250|720x255|844x270|932x350)$/.test(preview || '')
      ? preview.split('x').map(Number)
      : null;
    query.delete('canvas-preview');
    query.delete('source');
    frame.src = './desktop-game.html' + (query.size ? '?' + query.toString() : '') + win.location.hash;

    const postToFrame = (payload) => {
      try {
        frame.contentWindow?.postMessage(payload, win.location.origin);
      } catch {
        // Ignore cross-origin or unloaded frame errors.
      }
    };

    const notifyPinch = () => {
      postToFrame({ type: 'whole-canvas-mode', active: pinchActive });
    };

    const notifySmartphonePWA = () => {
      postToFrame({ type: 'itachikutsu-smartphone-pwa', active: smartphonePWA });
    };

    function showToast(message) {
      if (!toastEl) return;
      toastEl.textContent = message;
      toastEl.hidden = false;
      if (toastTimer) win.clearTimeout(toastTimer);
      toastTimer = win.setTimeout(() => {
        toastEl.hidden = true;
        toastTimer = 0;
      }, 4200);
    }

    win.__itachikutsuShowToast = showToast;

    function openGuide() {
      if (!guideBackdrop) return;
      guideBackdrop.hidden = false;
      guideClose?.focus();
    }

    function closeGuide() {
      if (!guideBackdrop) return;
      guideBackdrop.hidden = true;
      if (fsBtn && !fsBtn.hidden) fsBtn.focus();
    }

    function syncFullscreenUI() {
      const isFs = Boolean(getFullscreenElement(doc));
      doc.documentElement.setAttribute('data-fullscreen', isFs ? 'true' : 'false');
      if (fsBtn && fsLabel) {
        fsBtn.setAttribute('aria-pressed', isFs ? 'true' : 'false');
        fsBtn.setAttribute('aria-label', isFs ? '全画面表示を解除' : '全画面表示に切り替え（全画面でのプレイ推奨）');
        fsLabel.textContent = isFs ? 'EXIT FULLSCREEN' : 'FULLSCREEN';
      }
      postToFrame({ type: 'itachikutsu-fullscreen-state', fullscreen: isFs });
    }

    async function toggleFullscreen() {
      const isFs = Boolean(getFullscreenElement(doc));
      if (isFs) {
        try {
          if (doc.exitFullscreen) await doc.exitFullscreen();
          else if (doc.webkitExitFullscreen) doc.webkitExitFullscreen();
          else if (doc.mozCancelFullScreen) doc.mozCancelFullScreen();
          else if (doc.msExitFullscreen) doc.msExitFullscreen();
        } catch {
          showToast('全画面表示の解除に失敗しました。ESCキーでも解除できます。');
        }
        syncFullscreenUI();
        scheduleMultiplePaints();
        return;
      }

      if (!isFullscreenSupported(doc)) {
        if (isStandaloneApp(win)) {
          showToast('ホーム画面のWebアプリとして大画面表示中です。');
        } else if (detectIOS(win)) {
          openGuide();
        } else {
          showToast('お使いのブラウザーは全画面表示に対応していません。通常表示のままプレイできます。');
        }
        return;
      }

      try {
        const el = doc.documentElement;
        if (el.requestFullscreen) {
          try {
            await el.requestFullscreen({ navigationUI: 'hide' });
          } catch (err) {
            if (err && err.name === 'TypeError') {
              await el.requestFullscreen();
            } else {
              throw err;
            }
          }
        } else if (el.webkitRequestFullscreen) {
          el.webkitRequestFullscreen();
        } else if (el.mozRequestFullScreen) {
          el.mozRequestFullScreen();
        } else if (el.msRequestFullscreen) {
          el.msRequestFullscreen();
        }
        if (detectSmartphone(win, win.innerWidth, win.innerHeight)) {
          tryLockLandscape(win);
        }
      } catch {
        if (detectIOS(win) && !isStandaloneApp(win)) {
          openGuide();
        } else {
          showToast('この環境では全画面表示を開始できませんでした。通常表示のままプレイできます。');
        }
      }
      syncFullscreenUI();
      scheduleMultiplePaints();
    }

    // Synchronous hook for the same-origin in-game navigation rail button
    // so Fullscreen API receives a valid user activation gesture.
    win.__itachikutsuToggleFullscreen = toggleFullscreen;

    function positionControls(metrics) {
      const { vLeft, vTop, vw, vh, safe, vpLeft, vpTop, stageLeft, stageTop, scaledW, scaledH } = metrics;
      const stageScreenLeft = vpLeft + stageLeft;
      const stageScreenTop = vpTop + stageTop;
      const stageScreenRight = stageScreenLeft + scaledW;
      const stageScreenBottom = stageScreenTop + scaledH;
      const rightGap = vw - safe.right - stageScreenRight;
      const topGap = stageScreenTop - (vTop + safe.top);
      const bottomGap = vTop + vh - safe.bottom - stageScreenBottom;

      const fsTarget = fsDock || fsBtn;
      if (fsTarget) {
        // Smartphone PWA hides the fullscreen button everywhere; on title screen only backup remains.
        if (smartphonePWA && screenMode !== 'title') {
          fsTarget.hidden = true;
        } else {
          const wasHidden = fsTarget.hidden;
          if (wasHidden) {
            fsTarget.style.visibility = 'hidden';
            fsTarget.hidden = false;
          }
          const dockRect = fsTarget.getBoundingClientRect();
          const dockW = dockRect.width || 180;
          const dockH = dockRect.height || 46;
          if (wasHidden) {
            fsTarget.hidden = true;
            fsTarget.style.visibility = '';
          }

          const pad = 12;

          fsTarget.style.left = 'auto';
          fsTarget.style.right = 'auto';
          fsTarget.style.top = 'auto';
          fsTarget.style.bottom = 'auto';

          if (screenMode === 'title' || screenMode === 'prologue') {
            fsTarget.hidden = false;
            const titleRightInset = scaledW >= 420
              ? Math.round(Math.min(72, Math.max(36, scaledW * 0.045)))
              : 20;
            const rightEdge = Math.max(
              safe.right + titleRightInset,
              vw - stageScreenRight + titleRightInset
            );
            const clampedRight = Math.min(
              Math.max(safe.right + 12, rightEdge),
              Math.max(safe.right + 12, vw - safe.left - dockW - 12)
            );
            let topPos;
            if (topGap >= dockH + 14) {
              topPos = Math.max(vTop + safe.top + pad, stageScreenTop - dockH - 10);
            } else {
              topPos = Math.max(vTop + safe.top + pad, stageScreenTop + 14);
            }
            fsTarget.style.top = Math.round(topPos) + 'px';
            fsTarget.style.right = Math.round(clampedRight) + 'px';
          } else {
            if (topGap >= dockH + 14) {
              fsTarget.hidden = false;
              const rightEdge = Math.min(
                Math.max(safe.right + 20, vw - stageScreenRight + 16),
                Math.max(safe.right + 12, vw - safe.left - dockW - 12)
              );
              fsTarget.style.top = Math.round(Math.max(vTop + safe.top + 8, stageScreenTop - dockH - 8)) + 'px';
              fsTarget.style.right = Math.round(rightEdge) + 'px';
            } else if (rightGap >= dockW + 24) {
              fsTarget.hidden = false;
              fsTarget.style.top = Math.round(Math.max(vTop + safe.top + 10, stageScreenTop + 10)) + 'px';
              fsTarget.style.right = Math.round(safe.right + 16) + 'px';
            } else {
              fsTarget.hidden = true;
            }
          }
        }
      }

      if (rotateGuide) {
        const isCoarse = win.matchMedia ? win.matchMedia('(pointer: coarse)').matches : false;
        const isTouch = isCoarse || (win.navigator && win.navigator.maxTouchPoints > 0);
        const isPortrait = vh > vw && (isTouch || vw <= 680);

        if (!isPortrait && lastPortrait) {
          portraitDismissed = false;
        }
        lastPortrait = isPortrait;

        if (rotateTitle && rotateDesc) {
          if (smartphonePWA) {
            rotateTitle.textContent = '端末を横向きにしてください';
            rotateDesc.textContent = '横画面・全画面で快適にプレイできます。';
          } else {
            rotateTitle.textContent = '横画面でのプレイをおすすめします';
            rotateDesc.textContent = '端末を横向きにすると、画面いっぱいに見やすく快適にプレイできます。';
          }
        }

        const shouldShowRotate = isPortrait && !portraitDismissed;
        rotateGuide.hidden = !shouldShowRotate;
        if (shouldShowRotate) {
          const guideHeight = rotateGuide.getBoundingClientRect().height || 108;
          if (bottomGap >= guideHeight + 20) {
            const idealTop = stageScreenBottom + Math.min(24, (bottomGap - guideHeight) / 2);
            rotateGuide.style.top = Math.round(idealTop) + 'px';
            rotateGuide.style.bottom = 'auto';
          } else {
            rotateGuide.style.top = 'auto';
            rotateGuide.style.bottom = Math.round(safe.bottom + 12) + 'px';
          }
        }
      }

      if (tools) {
        const showTools = pinchActive && screenMode === 'game';
        tools.hidden = !showTools;
        if (showTools) {
          tools.style.left = Math.round(vLeft + safe.left + 8) + 'px';
          tools.style.bottom = Math.round(safe.bottom + 8) + 'px';
          tools.style.top = 'auto';
        }
      }
    }

    function paint(anchor) {
      const vv = win.visualViewport;
      const vvUnzoomed = vv && (vv.scale || 1) <= 1.01;
      const vw = Math.max(1, Math.floor(vvUnzoomed ? vv.width : doc.documentElement.clientWidth || win.innerWidth));
      const vh = Math.max(1, Math.floor(vvUnzoomed ? vv.height : doc.documentElement.clientHeight || win.innerHeight));
      const vLeft = vvUnzoomed ? Math.floor(vv.offsetLeft || 0) : 0;
      const vTop = vvUnzoomed ? Math.floor(vv.offsetTop || 0) : 0;
      const safe = readSafeInsets(win, probe);

      const availW = previewSize ? previewSize[0] : Math.max(1, vw - safe.left - safe.right);
      const availH = previewSize ? previewSize[1] : Math.max(1, vh - safe.top - safe.bottom);
      const vpLeft = previewSize ? Math.max(0, Math.floor((vw - availW) / 2)) : vLeft + safe.left;
      const vpTop = previewSize ? Math.max(0, Math.floor((vh - availH) / 2)) : vTop + safe.top;

      const isPWA = isStandaloneApp(win);
      const isPhone = detectSmartphone(win, vw, vh);
      const nextSmartphonePWA = Boolean(isPWA && isPhone);
      if (nextSmartphonePWA !== smartphonePWA) {
        smartphonePWA = nextSmartphonePWA;
        notifySmartphonePWA();
      }

      doc.documentElement.setAttribute('data-display-mode', isPWA ? 'pwa' : 'browser');
      doc.documentElement.setAttribute('data-smartphone-pwa', smartphonePWA ? 'true' : 'false');

      const isCoarse = win.matchMedia ? win.matchMedia('(pointer: coarse)').matches : false;
      const nextPinch = Boolean(
        previewSize ||
        eligible({
          width: availW,
          height: availH,
          coarse: isCoarse,
          screenWidth: win.screen ? win.screen.width : vw,
          screenHeight: win.screen ? win.screen.height : vh,
        })
      );

      if (nextPinch !== pinchActive) {
        pinchActive = nextPinch;
        zoom = 1;
        notifyPinch();
      }

      doc.documentElement.setAttribute('data-whole-canvas', 'true');
      doc.documentElement.setAttribute('data-screen-mode', screenMode);

      Object.assign(viewport.style, {
        left: vpLeft + 'px',
        top: vpTop + 'px',
        width: availW + 'px',
        height: availH + 'px',
      });
      viewport.setAttribute('data-zoomed', zoom > 1.001 ? 'true' : 'false');

      g = geometry(availW, availH, zoom);

      Object.assign(surface.style, {
        width: g.surfaceWidth + 'px',
        height: g.surfaceHeight + 'px',
      });
      Object.assign(holder.style, {
        left: g.left + 'px',
        top: g.top + 'px',
        width: g.width + 'px',
        height: g.height + 'px',
      });
      Object.assign(frame.style, {
        width: design.width + 'px',
        height: design.height + 'px',
        zoom: '1',
        transform: `scale(${g.scale})`,
      });

      if (ratioEl) ratioEl.textContent = Math.round(zoom * 100) + '%';

      if (anchor) {
        viewport.scrollLeft = anchor.x * g.scale + g.left - anchor.screenX;
        viewport.scrollTop = anchor.y * g.scale + g.top - anchor.screenY;
      } else if (zoom <= 1.001) {
        viewport.scrollLeft = 0;
        viewport.scrollTop = 0;
      }

      positionControls({
        vLeft,
        vTop,
        vw,
        vh,
        safe,
        vpLeft,
        vpTop,
        stageLeft: g.left,
        stageTop: g.top,
        scaledW: g.width,
        scaledH: g.height,
      });
    }

    function schedule() {
      if (win.visualViewport && (win.visualViewport.scale || 1) > 1.01) return;
      if (!raf) {
        raf = win.requestAnimationFrame(() => {
          raf = 0;
          paint();
        });
      }
    }

    function scheduleMultiplePaints() {
      schedule();
      win.setTimeout(() => paint(), 120);
      win.setTimeout(() => paint(), 360);
    }

    function changeZoom(value) {
      if (!g) return;
      const rect = viewport.getBoundingClientRect();
      const anchor = {
        x: (viewport.scrollLeft + rect.width / 2 - g.left) / g.scale,
        y: (viewport.scrollTop + rect.height / 2 - g.top) / g.scale,
        screenX: rect.width / 2,
        screenY: rect.height / 2,
      };
      zoom = Math.max(1, Math.min(4, value));
      paint(anchor);
    }

    const plusBtn = doc.getElementById('canvas-plus');
    const minusBtn = doc.getElementById('canvas-minus');
    const resetBtn = doc.getElementById('canvas-reset');
    if (plusBtn) plusBtn.onclick = () => changeZoom(zoom * 1.35);
    if (minusBtn) minusBtn.onclick = () => changeZoom(zoom / 1.35);
    if (resetBtn) resetBtn.onclick = () => {
      zoom = 1;
      paint();
    };

    if (fsBtn) fsBtn.addEventListener('click', toggleFullscreen);
    if (rotateDismiss) {
      rotateDismiss.addEventListener('click', () => {
        portraitDismissed = true;
        paint();
      });
    }
    if (guideClose) guideClose.addEventListener('click', closeGuide);
    if (guideBackdrop) {
      guideBackdrop.addEventListener('click', (e) => {
        if (e.target === guideBackdrop) closeGuide();
      });
    }
    doc.addEventListener('keydown', (e) => {
      if (e.key === 'Escape' && guideBackdrop && !guideBackdrop.hidden) {
        closeGuide();
      }
    });

    const onFullscreenChange = () => {
      syncFullscreenUI();
      zoom = 1;
      scheduleMultiplePaints();
    };
    const onFullscreenError = () => {
      syncFullscreenUI();
      showToast('全画面表示に切り替えられませんでした。通常表示のままプレイできます。');
    };

    doc.addEventListener('fullscreenchange', onFullscreenChange);
    doc.addEventListener('webkitfullscreenchange', onFullscreenChange);
    doc.addEventListener('mozfullscreenchange', onFullscreenChange);
    doc.addEventListener('MSFullscreenChange', onFullscreenChange);
    doc.addEventListener('fullscreenerror', onFullscreenError);
    doc.addEventListener('webkitfullscreenerror', onFullscreenError);

    // Attempt landscape lock gently when running as a smartphone PWA
    if (isStandaloneApp(win) && detectSmartphone(win, win.innerWidth, win.innerHeight)) {
      tryLockLandscape(win);
      doc.addEventListener('pointerdown', () => tryLockLandscape(win), { once: true, passive: true });
    }

    frame.addEventListener('load', () => {
      notifyPinch();
      notifySmartphonePWA();
      syncFullscreenUI();
      schedule();
    });

    win.addEventListener('message', (e) => {
      if (e.source !== frame.contentWindow || e.origin !== win.location.origin) return;
      const d = e.data;
      if (!d || typeof d !== 'object') return;

      if (d.type === 'itachikutsu-toggle-fullscreen') {
        toggleFullscreen();
        return;
      }

      if (
        d.type === 'itachikutsu-screen-state' &&
        (d.mode === 'title' || d.mode === 'prologue' || d.mode === 'game')
      ) {
        if (screenMode !== d.mode) {
          screenMode = d.mode;
          if (screenMode === 'title' && zoom !== 1) zoom = 1;
          paint();
        }
        return;
      }

      if (!pinchActive || !g) return;
      if (d.type === 'whole-canvas-pinch-start' && [d.x, d.y].every(Number.isFinite)) {
        gesture = {
          zoom,
          x: d.x,
          y: d.y,
          screenX: d.x * g.scale + g.left - viewport.scrollLeft,
          screenY: d.y * g.scale + g.top - viewport.scrollTop,
        };
      } else if (
        d.type === 'whole-canvas-pinch' &&
        gesture &&
        [d.ratio, d.dx, d.dy].every(Number.isFinite)
      ) {
        zoom = Math.max(1, Math.min(4, gesture.zoom * d.ratio));
        paint({
          x: gesture.x,
          y: gesture.y,
          screenX: gesture.screenX + d.dx,
          screenY: gesture.screenY + d.dy,
        });
      } else if (d.type === 'whole-canvas-pinch-end') {
        gesture = null;
      }
    });

    win.addEventListener('resize', schedule, { passive: true });
    win.addEventListener('orientationchange', () => {
      zoom = 1;
      if (smartphonePWA) tryLockLandscape(win);
      scheduleMultiplePaints();
    }, { passive: true });
    win.visualViewport?.addEventListener('resize', schedule, { passive: true });
    win.visualViewport?.addEventListener('scroll', schedule, { passive: true });
    doc.addEventListener('visibilitychange', () => {
      if (!doc.hidden) scheduleMultiplePaints();
    });

    syncFullscreenUI();
    paint();
  }

  return { design, eligible, geometry, isStandaloneApp, detectSmartphone, mount };
});
