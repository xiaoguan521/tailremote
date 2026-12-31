import { readStorage, removeStorage, writeStorage } from './api.js';
import { t } from './i18n.js';

export const TOOLBAR_POS_KEY = 'tailremote.toolbarPos';

const clamp01 = (v) => Math.max(0, Math.min(1, v));

export function clampToolbarPosition({
  left,
  top,
  width,
  height,
  viewportWidth,
  viewportHeight,
  margin = 8,
  topMargin = 8,
}) {
  const minLeft = margin;
  const maxLeft = Math.max(minLeft, viewportWidth - width - margin);
  const minTop = Math.max(margin, topMargin);
  const maxTop = Math.max(minTop, viewportHeight - height - margin);
  return {
    left: Math.max(minLeft, Math.min(left, maxLeft)),
    top: Math.max(minTop, Math.min(top, maxTop)),
    minLeft,
    maxLeft,
    minTop,
    maxTop,
  };
}

export function ratioFromPosition({ left, top, minLeft, maxLeft, minTop, maxTop }) {
  const rx = maxLeft > minLeft ? clamp01((left - minLeft) / (maxLeft - minLeft)) : 0.5;
  const ry = maxTop > minTop ? clamp01((top - minTop) / (maxTop - minTop)) : 0;
  return {
    rx: Number(rx.toFixed(6)),
    ry: Number(ry.toFixed(6)),
  };
}

export function positionFromRatio({
  rx,
  ry,
  width,
  height,
  viewportWidth,
  viewportHeight,
  margin = 8,
  topMargin = 8,
}) {
  const bounds = clampToolbarPosition({
    left: margin,
    top: topMargin,
    width,
    height,
    viewportWidth,
    viewportHeight,
    margin,
    topMargin,
  });
  const nx = clamp01(Number.isFinite(rx) ? rx : 0.5);
  const ny = clamp01(Number.isFinite(ry) ? ry : 0);
  return {
    ...bounds,
    left: bounds.minLeft + nx * (bounds.maxLeft - bounds.minLeft),
    top: bounds.minTop + ny * (bounds.maxTop - bounds.minTop),
  };
}

export function computeRevealPosition({
  toolbarLeft,
  toolbarTop,
  toolbarWidth,
  toolbarHeight,
  revealWidth,
  revealHeight,
  viewportWidth,
  viewportHeight,
  margin = 8,
  topMargin = 5,
}) {
  const halfW = revealWidth / 2;
  const minCenterX = margin + halfW;
  const maxCenterX = Math.max(minCenterX, viewportWidth - margin - halfW);
  const centerX = Math.max(minCenterX, Math.min(toolbarLeft + toolbarWidth / 2, maxCenterX));
  const rawTop =
    toolbarTop <= topMargin + 16
      ? Math.max(topMargin, toolbarTop - 6)
      : toolbarTop + (toolbarHeight - revealHeight) / 2;
  const maxTop = Math.max(topMargin, viewportHeight - revealHeight - margin);
  const top = Math.max(topMargin, Math.min(rawTop, maxTop));
  return { centerX, top };
}

export function computePanelPosition({
  toolbarRect,
  panelWidth,
  panelHeight,
  viewportWidth,
  viewportHeight,
  margin = 12,
  gap = 8,
}) {
  const width = Math.min(panelWidth || 368, Math.max(0, viewportWidth - margin * 2));
  const centerX = toolbarRect.left + toolbarRect.width / 2;
  const maxLeft = Math.max(margin, viewportWidth - width - margin);
  const left = Math.max(margin, Math.min(centerX - width / 2, maxLeft));

  const spaceBelow = Math.max(0, viewportHeight - toolbarRect.bottom - gap - margin);
  const spaceAbove = Math.max(0, toolbarRect.top - gap - margin);
  const needed = Math.min(Math.max(panelHeight || 0, 180), 360);
  const placeAbove = spaceBelow < needed && spaceAbove > spaceBelow;

  if (placeAbove) {
    return {
      placement: 'above',
      left: Math.round(left),
      top: null,
      bottom: Math.round(Math.max(margin, viewportHeight - toolbarRect.top + gap)),
      maxHeight: Math.max(120, Math.floor(spaceAbove)),
    };
  }
  return {
    placement: 'below',
    left: Math.round(left),
    top: Math.round(Math.max(margin, toolbarRect.bottom + gap)),
    bottom: null,
    maxHeight: Math.max(120, Math.floor(spaceBelow)),
  };
}

function parseSavedRatio(raw) {
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw);
    if (
      parsed &&
      typeof parsed === 'object' &&
      Number.isFinite(parsed.rx) &&
      Number.isFinite(parsed.ry)
    ) {
      return { rx: clamp01(parsed.rx), ry: clamp01(parsed.ry) };
    }
  } catch {}
  return null;
}

export function installToolbarDrag({
  toolbar,
  handle,
  revealBar,
  panel,
  liveRegion,
  onDragStart,
  onDragEnd,
  restoreStageFocus,
} = {}) {
  if (!toolbar) {
    return {
      isDragging: () => false,
      hasCustomPosition: () => false,
      reposition: () => {},
      positionPanel: () => {},
      resetPosition: () => {},
    };
  }

  let customRatio = parseSavedRatio(readStorage('localStorage', TOOLBAR_POS_KEY));
  let dragging = false;
  let activeDrag = null;
  let liveTimer = null;
  let suppressToolbarClick = false;
  let suppressToolbarClickTimer = null;
  let suppressRevealClick = false;
  let suppressRevealClickTimer = null;

  // Reveal the drag handle now that JavaScript drag support is active.
  if (handle) handle.hidden = false;

  const viewportMetrics = () => {
    const host = toolbar.offsetParent || document.documentElement;
    return {
      width: host.clientWidth || window.innerWidth || 0,
      height: host.clientHeight || window.innerHeight || 0,
    };
  };

  // Capture any safe-area inset from the default CSS top before applying custom placement.
  let safeTopInset = 0;
  try {
    const computedTop = parseFloat(getComputedStyle(toolbar).top);
    if (Number.isFinite(computedTop) && computedTop > 12) {
      safeTopInset = Math.min(80, Math.round(computedTop - 12));
    }
  } catch {}

  const topMargin = () => Math.max(8, safeTopInset + 8);
  const revealTopMargin = () => Math.max(5, safeTopInset + 5);

  const toolbarSize = () => ({
    width: toolbar.offsetWidth || 200,
    height: toolbar.offsetHeight || 40,
  });

  const revealSize = () => ({
    width: revealBar?.offsetWidth || 56,
    height: revealBar?.offsetHeight || 12,
  });

  function announce(message) {
    if (!liveRegion || !message) return;
    clearTimeout(liveTimer);
    liveRegion.textContent = '';
    requestAnimationFrame(() => {
      liveRegion.textContent = message;
      liveTimer = setTimeout(() => {
        liveRegion.textContent = '';
        liveTimer = null;
      }, 1000);
    });
  }

  function currentToolbarRect() {
    const { width, height } = toolbarSize();
    const vp = viewportMetrics();
    if (customRatio) {
      const pos = positionFromRatio({
        rx: customRatio.rx,
        ry: customRatio.ry,
        width,
        height,
        viewportWidth: vp.width,
        viewportHeight: vp.height,
        margin: 8,
        topMargin: topMargin(),
      });
      return {
        left: pos.left,
        top: pos.top,
        right: pos.left + width,
        bottom: pos.top + height,
        width,
        height,
      };
    }
    if (!toolbar.classList.contains('collapsed')) {
      const r = toolbar.getBoundingClientRect();
      if (r.width > 0 && r.height > 0) {
        return {
          left: r.left,
          top: r.top,
          right: r.right,
          bottom: r.bottom,
          width: r.width,
          height: r.height,
        };
      }
    }
    const left = Math.max(8, (vp.width - width) / 2);
    const top = Math.max(12, safeTopInset + 12);
    return { left, top, right: left + width, bottom: top + height, width, height };
  }

  function positionPanel(overrideRect = null) {
    if (!panel) return;
    if (!customRatio && !overrideRect) {
      panel.classList.remove('custom-pos', 'placed-above');
      panel.style.left = '';
      panel.style.top = '';
      panel.style.bottom = '';
      panel.style.maxHeight = '';
      return;
    }
    if (!panel.open) return;
    const tbRect = overrideRect || currentToolbarRect();
    const vp = viewportMetrics();
    const panelWidth = panel.offsetWidth || Math.min(368, Math.max(0, vp.width - 24));
    const panelHeight = Math.max(panel.offsetHeight || 0, panel.scrollHeight || 0);
    const pos = computePanelPosition({
      toolbarRect: tbRect,
      panelWidth,
      panelHeight,
      viewportWidth: vp.width,
      viewportHeight: vp.height,
    });
    panel.classList.add('custom-pos');
    panel.classList.toggle('placed-above', pos.placement === 'above');
    panel.style.left = pos.left + 'px';
    panel.style.top = pos.top === null ? 'auto' : pos.top + 'px';
    panel.style.bottom = pos.bottom === null ? 'auto' : pos.bottom + 'px';
    panel.style.maxHeight = pos.maxHeight + 'px';
  }

  function applyPosition() {
    if (!customRatio) {
      toolbar.classList.remove('custom-pos');
      toolbar.style.left = '';
      toolbar.style.top = '';
      if (revealBar) {
        revealBar.classList.remove('custom-pos');
        revealBar.style.left = '';
        revealBar.style.top = '';
      }
      positionPanel();
      return;
    }
    const vp = viewportMetrics();
    if (vp.width <= 0 || vp.height <= 0) return;
    const { width, height } = toolbarSize();
    const pos = positionFromRatio({
      rx: customRatio.rx,
      ry: customRatio.ry,
      width,
      height,
      viewportWidth: vp.width,
      viewportHeight: vp.height,
      margin: 8,
      topMargin: topMargin(),
    });
    const roundedTop = Math.round(pos.top);
    const centerX = Math.round(pos.left + width / 2);
    toolbar.classList.add('custom-pos');
    toolbar.style.left = centerX + 'px';
    toolbar.style.top = roundedTop + 'px';

    if (revealBar) {
      const revSize = revealSize();
      const rev = computeRevealPosition({
        toolbarLeft: centerX - width / 2,
        toolbarTop: roundedTop,
        toolbarWidth: width,
        toolbarHeight: height,
        revealWidth: revSize.width,
        revealHeight: revSize.height,
        viewportWidth: vp.width,
        viewportHeight: vp.height,
        margin: 8,
        topMargin: revealTopMargin(),
      });
      revealBar.classList.add('custom-pos');
      revealBar.style.left = Math.round(rev.centerX) + 'px';
      revealBar.style.top = Math.round(rev.top) + 'px';
    }

    positionPanel({
      left: centerX - width / 2,
      top: roundedTop,
      right: centerX + width / 2,
      bottom: roundedTop + height,
      width,
      height,
    });
  }

  function saveRatio(nextRatio) {
    customRatio = nextRatio;
    if (customRatio) {
      writeStorage('localStorage', TOOLBAR_POS_KEY, JSON.stringify(customRatio));
    } else {
      removeStorage('localStorage', TOOLBAR_POS_KEY);
    }
    applyPosition();
  }

  function resetPosition({ announceMove = false } = {}) {
    saveRatio(null);
    if (announceMove) announce(t('toolbar.movedReset'));
  }

  function armToolbarClickSuppression() {
    suppressToolbarClick = true;
    clearTimeout(suppressToolbarClickTimer);
    suppressToolbarClickTimer = setTimeout(() => {
      suppressToolbarClick = false;
      suppressToolbarClickTimer = null;
    }, 400);
  }

  function armRevealClickSuppression() {
    suppressRevealClick = true;
    clearTimeout(suppressRevealClickTimer);
    suppressRevealClickTimer = setTimeout(() => {
      suppressRevealClick = false;
      suppressRevealClickTimer = null;
    }, 400);
  }

  window.addEventListener(
    'click',
    (e) => {
      if (suppressToolbarClick && toolbar.contains(e.target)) {
        suppressToolbarClick = false;
        clearTimeout(suppressToolbarClickTimer);
        suppressToolbarClickTimer = null;
        e.preventDefault();
        e.stopImmediatePropagation();
        return;
      }
      if (suppressRevealClick && revealBar?.contains(e.target)) {
        suppressRevealClick = false;
        clearTimeout(suppressRevealClickTimer);
        suppressRevealClickTimer = null;
        e.preventDefault();
        e.stopImmediatePropagation();
      }
    },
    true,
  );

  function finishDrag(e, commit) {
    if (!activeDrag) return;
    if (e && e.pointerId != null && e.pointerId !== activeDrag.pointerId) return;
    const state = activeDrag;
    activeDrag = null;

    window.removeEventListener('pointermove', onWindowPointerMove, true);
    window.removeEventListener('pointerup', onWindowPointerUp, true);
    window.removeEventListener('pointercancel', onWindowPointerCancel, true);
    window.removeEventListener('blur', onWindowPointerCancel);
    if (state.capturedEl) {
      state.capturedEl.removeEventListener('lostpointercapture', onLostPointerCapture);
      if (state.capturedEl.hasPointerCapture?.(state.pointerId)) {
        try {
          state.capturedEl.releasePointerCapture(state.pointerId);
        } catch {}
      }
    }

    const wasMoved = state.moved;
    dragging = false;

    if (state.kind === 'toolbar') {
      toolbar.style.removeProperty('--drag-x');
      toolbar.style.removeProperty('--drag-y');
      if (wasMoved) {
        armToolbarClickSuppression();
        if (commit && state.lastClamped) {
          saveRatio(ratioFromPosition(state.lastClamped));
        } else {
          applyPosition();
        }
        // Flush layout while .dragging keeps transition: none so clearing --drag-x/--drag-y never triggers a transform bounce.
        void toolbar.offsetWidth;
      }
      toolbar.classList.remove('dragging');
      handle?.classList.remove('dragging');
      if (wasMoved) {
        onDragEnd?.();
        restoreStageFocus?.(toolbar);
      }
    } else if (state.kind === 'reveal' && revealBar) {
      revealBar.style.removeProperty('--drag-x');
      revealBar.style.removeProperty('--drag-y');
      if (wasMoved) {
        armRevealClickSuppression();
        if (commit && state.lastClamped) {
          const vp = viewportMetrics();
          const tb = toolbarSize();
          const revCenterX = state.lastClamped.left + state.width / 2;
          const revTop = state.lastClamped.top;
          const rawTbTop =
            revTop <= revealTopMargin() + 10
              ? topMargin()
              : revTop + state.height / 2 - tb.height / 2;
          const tbClamped = clampToolbarPosition({
            left: revCenterX - tb.width / 2,
            top: rawTbTop,
            width: tb.width,
            height: tb.height,
            viewportWidth: vp.width,
            viewportHeight: vp.height,
            margin: 8,
            topMargin: topMargin(),
          });
          saveRatio(ratioFromPosition(tbClamped));
        } else {
          applyPosition();
        }
        void revealBar.offsetWidth;
      }
      revealBar.classList.remove('dragging');
      if (wasMoved) {
        onDragEnd?.();
        restoreStageFocus?.(revealBar);
      }
    }
  }

  function onWindowPointerMove(e) {
    if (!activeDrag || e.pointerId !== activeDrag.pointerId) return;
    if (e.pointerType === 'mouse' && !(e.buttons & 1)) {
      finishDrag(e, true);
      return;
    }
    const dx = e.clientX - activeDrag.startClientX;
    const dy = e.clientY - activeDrag.startClientY;

    if (!activeDrag.moved) {
      if (Math.hypot(dx, dy) < activeDrag.threshold) return;
      activeDrag.moved = true;
      dragging = true;
      onDragStart?.();

      if (activeDrag.kind === 'toolbar') {
        toolbar.classList.add('custom-pos', 'dragging');
        handle?.classList.add('dragging');
        toolbar.style.left = Math.round(activeDrag.startLeft + activeDrag.width / 2) + 'px';
        toolbar.style.top = Math.round(activeDrag.startTop) + 'px';
        if (activeDrag.captureOnMove) {
          try {
            toolbar.setPointerCapture?.(e.pointerId);
            activeDrag.capturedEl = toolbar;
            toolbar.addEventListener('lostpointercapture', onLostPointerCapture);
          } catch {}
        }
      } else if (activeDrag.kind === 'reveal' && revealBar) {
        revealBar.classList.add('custom-pos', 'dragging');
        revealBar.style.left = Math.round(activeDrag.startLeft + activeDrag.width / 2) + 'px';
        revealBar.style.top = Math.round(activeDrag.startTop) + 'px';
        try {
          revealBar.setPointerCapture?.(e.pointerId);
          activeDrag.capturedEl = revealBar;
          revealBar.addEventListener('lostpointercapture', onLostPointerCapture);
        } catch {}
      }
    }

    e.preventDefault();
    const clamped = clampToolbarPosition({
      left: activeDrag.startLeft + dx,
      top: activeDrag.startTop + dy,
      width: activeDrag.width,
      height: activeDrag.height,
      viewportWidth: activeDrag.viewportWidth,
      viewportHeight: activeDrag.viewportHeight,
      margin: 8,
      topMargin: activeDrag.minTop,
    });
    activeDrag.lastClamped = clamped;
    const tx = clamped.left - activeDrag.startLeft;
    const ty = clamped.top - activeDrag.startTop;

    if (activeDrag.kind === 'toolbar') {
      toolbar.style.setProperty('--drag-x', `${tx.toFixed(1)}px`);
      toolbar.style.setProperty('--drag-y', `${ty.toFixed(1)}px`);
      if (panel?.open) {
        positionPanel({
          left: clamped.left,
          top: clamped.top,
          right: clamped.left + activeDrag.width,
          bottom: clamped.top + activeDrag.height,
          width: activeDrag.width,
          height: activeDrag.height,
        });
      }
    } else if (activeDrag.kind === 'reveal' && revealBar) {
      revealBar.style.setProperty('--drag-x', `${tx.toFixed(1)}px`);
      revealBar.style.setProperty('--drag-y', `${ty.toFixed(1)}px`);
    }
  }

  function onWindowPointerUp(e) {
    finishDrag(e, true);
  }

  function onWindowPointerCancel(e) {
    finishDrag(e, true);
  }

  function onLostPointerCapture(e) {
    finishDrag(e, true);
  }

  function beginDrag(kind, e, { isHandle = false } = {}) {
    if (activeDrag) return;
    if (e.button !== 0) return;
    // A new press is a separate interaction, even just after a cancelled touch.
    suppressToolbarClick = suppressRevealClick = false;
    if (kind === 'toolbar' && toolbar.classList.contains('collapsed')) return;

    const vp = viewportMetrics();
    if (vp.width <= 0 || vp.height <= 0) return;

    let startLeft, startTop, width, height, minTop;
    if (kind === 'toolbar') {
      const rect = currentToolbarRect();
      startLeft = rect.left;
      startTop = rect.top;
      width = rect.width;
      height = rect.height;
      minTop = topMargin();
    } else {
      const rect = revealBar.getBoundingClientRect();
      const size = revealSize();
      width = size.width;
      height = size.height;
      startLeft = rect.left + (rect.width - width) / 2;
      startTop = rect.top;
      minTop = revealTopMargin();
    }

    activeDrag = {
      kind,
      pointerId: e.pointerId,
      startClientX: e.clientX,
      startClientY: e.clientY,
      startLeft,
      startTop,
      width,
      height,
      viewportWidth: vp.width,
      viewportHeight: vp.height,
      minTop,
      threshold: isHandle ? 4 : 6,
      moved: false,
      lastClamped: null,
      capturedEl: null,
      captureOnMove: !isHandle,
    };

    if (isHandle && handle) {
      try {
        handle.setPointerCapture?.(e.pointerId);
        activeDrag.capturedEl = handle;
        handle.addEventListener('lostpointercapture', onLostPointerCapture);
      } catch {}
    }

    window.addEventListener('pointermove', onWindowPointerMove, true);
    window.addEventListener('pointerup', onWindowPointerUp, true);
    window.addEventListener('pointercancel', onWindowPointerCancel, true);
    window.addEventListener('blur', onWindowPointerCancel);
  }

  toolbar.addEventListener('pointerdown', (e) => {
    const isHandle = Boolean(handle && handle.contains(e.target));
    if (!isHandle && e.target.closest('input, select, textarea, a')) return;
    beginDrag('toolbar', e, { isHandle });
  });

  if (revealBar) {
    revealBar.addEventListener('pointerdown', (e) => {
      beginDrag('reveal', e);
    });
  }

  if (handle) {
    handle.addEventListener('dblclick', (e) => {
      e.preventDefault();
      resetPosition({ announceMove: true });
      restoreStageFocus?.(handle);
    });

    handle.addEventListener('keydown', (e) => {
      if (e.key === 'Home' || e.key === '0') {
        e.preventDefault();
        e.stopPropagation();
        resetPosition({ announceMove: true });
        return;
      }
      const step = e.shiftKey ? 48 : 16;
      let dx = 0;
      let dy = 0;
      let msgKey = '';
      if (e.key === 'ArrowLeft') {
        dx = -step;
        msgKey = 'toolbar.movedLeft';
      } else if (e.key === 'ArrowRight') {
        dx = step;
        msgKey = 'toolbar.movedRight';
      } else if (e.key === 'ArrowUp') {
        dy = -step;
        msgKey = 'toolbar.movedUp';
      } else if (e.key === 'ArrowDown') {
        dy = step;
        msgKey = 'toolbar.movedDown';
      } else {
        return;
      }
      e.preventDefault();
      e.stopPropagation();
      const vp = viewportMetrics();
      const rect = currentToolbarRect();
      const clamped = clampToolbarPosition({
        left: rect.left + dx,
        top: rect.top + dy,
        width: rect.width,
        height: rect.height,
        viewportWidth: vp.width,
        viewportHeight: vp.height,
        margin: 8,
        topMargin: topMargin(),
      });
      saveRatio(ratioFromPosition(clamped));
      announce(t(msgKey));
    });
  }

  const onResize = () => {
    if (dragging) return;
    if (customRatio) applyPosition();
    else if (panel?.open) positionPanel();
  };
  window.addEventListener('resize', onResize);
  document.addEventListener('fullscreenchange', onResize);
  screen?.orientation?.addEventListener?.('change', onResize);

  if (typeof ResizeObserver === 'function') {
    const toolbarObserver = new ResizeObserver(() => {
      if (!dragging && customRatio) applyPosition();
    });
    toolbarObserver.observe(toolbar);

    if (panel) {
      const panelObserver = new ResizeObserver(() => {
        if (panel.open && customRatio && !dragging) positionPanel();
      });
      panelObserver.observe(panel);
    }
  }

  if (customRatio) applyPosition();

  return {
    isDragging: () => dragging,
    hasCustomPosition: () => Boolean(customRatio),
    reposition: applyPosition,
    positionPanel: () => positionPanel(),
    resetPosition,
  };
}
