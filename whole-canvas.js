/* Unified 16:9 viewport scaling & Fullscreen controller.
   No game logic, balance, or save state is accessed or modified. */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else api.mount(root);
})(typeof window !== 'undefined' ? window : this, () => {
  'use strict';

  const design = { width: 1920, height: 1080 };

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
    const mql = win.matchMedia ? win.matchMedia('(display-mode: standalone)') : null;
    return Boolean((mql && mql.matches) || (win.navigator && win.navigator.standalone === true));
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
    const fsBtn = doc.getElementById('fullscreen-btn');
    const fsLabel = doc.getElementById('fullscreen-label');
    const rotateGuide = doc.getElementById('rotate-guide');
    const rotateDismiss = doc.getElementById('rotate-dismiss');
    const guideBackdrop = doc.getElementById('fs-guide-backdrop');
    const guideClose = doc.getElementById('fs-guide-close');
    const toastEl = doc.getElementById('fs-toast');

    let zoom = 1;
    let g = null;
    let pinchActive = false;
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
    frame.src = 'desktop-game.html' + (query.size ? '?' + query.toString() : '') + win.location.hash;

    const notifyPinch = () => {
      try {
        frame.contentWindow?.postMessage({ type: 'whole-canvas-mode', active: pinchActive }, win.location.origin);
      } catch {
        // Ignore cross-origin or unloaded frame errors.
      }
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

    function openGuide() {
      if (!guideBackdrop) return;
      guideBackdrop.hidden = false;
      guideClose?.focus();
    }

    function closeGuide() {
      if (!guideBackdrop) return;
      guideBackdrop.hidden = true;
      fsBtn?.focus();
    }

    function syncFullscreenUI() {
      const isFs = Boolean(getFullscreenElement(doc));
      doc.documentElement.setAttribute('data-fullscreen', isFs ? 'true' : 'false');
      if (fsBtn && fsLabel) {
        fsBtn.setAttribute('aria-pressed', isFs ? 'true' : 'false');
        fsBtn.setAttribute('aria-label', isFs ? '全画面表示を解除' : '全画面表示に切り替え');
        fsLabel.textContent = isFs ? 'EXIT FULLSCREEN' : 'FULLSCREEN';
      }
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

    function positionControls(metrics) {
      const { vLeft, vTop, vw, vh, safe, vpLeft, vpTop, stageLeft, stageTop, scaledW, scaledH } = metrics;
      const stageScreenLeft = vpLeft + stageLeft;
      const stageScreenTop = vpTop + stageTop;
      const stageScreenRight = stageScreenLeft + scaledW;
      const stageScreenBottom = stageScreenTop + scaledH;
      const rightGap = vw - safe.right - stageScreenRight;
      const topGap = stageScreenTop - (vTop + safe.top);
      const bottomGap = vTop + vh - safe.bottom - stageScreenBottom;

      if (fsBtn) {
        const btnRect = fsBtn.getBoundingClientRect();
        const btnW = btnRect.width || 160;
        const btnH = btnRect.height || 46;
        const pad = 12;

        // Reset positioning properties before placing
        fsBtn.style.left = 'auto';
        fsBtn.style.right = 'auto';
        fsBtn.style.top = 'auto';
        fsBtn.style.bottom = 'auto';

        if (screenMode === 'title') {
          // Title screen: top-right with comfortable breathing room from the right edge,
          // never overlapping the title logo or main menu.
          const titleRightInset = scaledW >= 420
            ? Math.round(Math.min(72, Math.max(36, scaledW * 0.045)))
            : 28;
          const rightEdge = Math.max(
            safe.right + titleRightInset,
            vw - stageScreenRight + titleRightInset
          );
          const clampedRight = Math.min(
            Math.max(safe.right + 12, rightEdge),
            Math.max(safe.right + 12, vw - safe.left - btnW - 12)
          );
          let topPos;
          if (topGap >= btnH + 14) {
            // Place cleanly just above the top-right corner of the 16:9 stage in portrait letterbox
            topPos = Math.max(vTop + safe.top + pad, stageScreenTop - btnH - 10);
          } else {
            // Place inside the open top-right corner of the title screen
            topPos = Math.max(vTop + safe.top + pad, stageScreenTop + 14);
          }
          fsBtn.style.top = Math.round(topPos) + 'px';
          fsBtn.style.right = Math.round(clampedRight) + 'px';
        } else {
          // Gameplay: accessible at all times with zero overlap on top-right hotspots & navigation rail.
          if (topGap >= btnH + 10) {
            // Plenty of letterbox space above the 16:9 stage (e.g. portrait phone/tablet)
            const rightEdge = Math.min(
              Math.max(safe.right + 24, vw - stageScreenRight + 20),
              Math.max(safe.right + 12, vw - safe.left - btnW - 12)
            );
            fsBtn.style.top = Math.round(Math.max(vTop + safe.top + 8, stageScreenTop - btnH - 8)) + 'px';
            fsBtn.style.right = Math.round(rightEdge) + 'px';
          } else if (rightGap >= btnW + 28) {
            // Plenty of pillarbox space on the right (e.g. ultrawide desktop/landscape phone)
            fsBtn.style.top = Math.round(Math.max(vTop + safe.top + 10, stageScreenTop + 10)) + 'px';
            fsBtn.style.right = Math.round(safe.right + 24) + 'px';
          } else {
            // Edge-to-edge 16:9 fit: anchor cleanly near the safe bottom-right corner
            // with extra left offset away from the far edge.
            fsBtn.style.bottom = Math.round(safe.bottom + 8) + 'px';
            fsBtn.style.right = Math.round(safe.right + 28) + 'px';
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

        const shouldShowRotate = isPortrait && !portraitDismissed;
        rotateGuide.hidden = !shouldShowRotate;
        if (shouldShowRotate) {
          const guideHeight = rotateGuide.getBoundingClientRect().height || 108;
          if (bottomGap >= guideHeight + 20) {
            // Center comfortably in the bottom letterbox region below the 16:9 canvas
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

    frame.addEventListener('load', () => {
      notifyPinch();
      schedule();
    });

    win.addEventListener('message', (e) => {
      if (e.source !== frame.contentWindow || e.origin !== win.location.origin) return;
      const d = e.data;
      if (!d || typeof d !== 'object') return;

      if (d.type === 'itachikutsu-screen-state' && (d.mode === 'title' || d.mode === 'game')) {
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
      scheduleMultiplePaints();
    }, { passive: true });
    win.visualViewport?.addEventListener('resize', schedule, { passive: true });
    win.visualViewport?.addEventListener('scroll', schedule, { passive: true });

    syncFullscreenUI();
    paint();
  }

  return { design, eligible, geometry, mount };
});
