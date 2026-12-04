import './styles/main.css';
import { initTheme } from './ui/themeManager.js';
import { initMobileViewport } from './ui/viewportManager.js';

function syncThemeToggleButton(btn, effectiveTheme) {
  if (!btn) return;
  const isDark = effectiveTheme === 'dark';
  btn.setAttribute('aria-pressed', String(isDark));
  btn.setAttribute(
    'aria-label',
    isDark ? 'Switch to light theme' : 'Switch to dark theme'
  );
  btn.textContent = isDark ? 'Light' : 'Dark';
}

export function bootstrapApp() {
  const viewport = initMobileViewport();
  const toggleBtn = document.getElementById('theme-toggle-btn');

  const theme = initTheme({
    onThemeChange(effectiveTheme) {
      syncThemeToggleButton(toggleBtn, effectiveTheme);
    },
  });

  syncThemeToggleButton(toggleBtn, theme.getEffectiveTheme());

  const onToggleClick = () => {
    theme.toggle();
  };

  toggleBtn?.addEventListener('click', onToggleClick);

  return {
    theme,
    viewport,
    destroy() {
      toggleBtn?.removeEventListener('click', onToggleClick);
      theme.destroy();
      viewport.destroy();
    },
  };
}

if (typeof document !== 'undefined') {
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', () => bootstrapApp(), {
      once: true,
    });
  } else {
    bootstrapApp();
  }
}
