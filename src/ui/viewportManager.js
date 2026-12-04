export function initMobileViewport({
  win = typeof window !== 'undefined' ? window : null,
  doc = typeof document !== 'undefined' ? document : null,
  keyboardThresholdPx = 120,
} = {}) {
  if (!win || !doc || !doc.documentElement) {
    return { destroy() {} };
  }

  const vv = win.visualViewport || null;
  let lastWidth = getViewportWidth();
  let baselineHeight = Math.max(getLayoutHeight(), getVisualHeight());
  let destroyed = false;

  function getViewportWidth() {
    return Math.round(
      vv?.width ?? win.innerWidth ?? doc.documentElement.clientWidth ?? 0
    );
  }

  function getLayoutHeight() {
    return Math.round(win.innerHeight || doc.documentElement.clientHeight || 0);
  }

  function getVisualHeight() {
    return Math.round(vv?.height ?? getLayoutHeight());
  }

  function update() {
    if (destroyed) return;

    const currentWidth = getViewportWidth();
    const layoutHeight = getLayoutHeight();
    const visualHeight = getVisualHeight();

    if (Math.abs(currentWidth - lastWidth) > 1) {
      lastWidth = currentWidth;
      baselineHeight = Math.max(layoutHeight, visualHeight);
    } else if (visualHeight > baselineHeight) {
      baselineHeight = visualHeight;
    }

    const heightDelta = Math.max(0, baselineHeight - visualHeight);
    const offsetTop = Math.round(vv?.offsetTop || 0);
    const visualVsLayout = vv
      ? Math.max(0, layoutHeight - visualHeight - offsetTop)
      : 0;
    const keyboardOffset = Math.max(heightDelta, visualVsLayout);
    const isKeyboardOpen = keyboardOffset >= keyboardThresholdPx;

    doc.documentElement.style.setProperty('--app-height', `${visualHeight}px`);
    doc.documentElement.style.setProperty(
      '--keyboard-offset',
      `${keyboardOffset}px`
    );

    if (doc.body && doc.body.classList) {
      doc.body.classList.toggle('keyboard-open', isKeyboardOpen);
    }
  }

  update();

  if (vv && typeof vv.addEventListener === 'function') {
    vv.addEventListener('resize', update);
    vv.addEventListener('scroll', update);
  }
  if (typeof win.addEventListener === 'function') {
    win.addEventListener('resize', update);
  }

  return {
    destroy() {
      if (destroyed) return;
      destroyed = true;
      if (vv && typeof vv.removeEventListener === 'function') {
        vv.removeEventListener('resize', update);
        vv.removeEventListener('scroll', update);
      }
      if (typeof win.removeEventListener === 'function') {
        win.removeEventListener('resize', update);
      }
    },
  };
}
