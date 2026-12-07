import { defineConfig } from 'vite';
import tailwindcss from '@tailwindcss/vite';
import { configDefaults } from 'vitest/config';

// Makes dist/index.html usable when opened directly (file://): no CORS-mode
// attributes and a classic deferred script instead of a module script.
function fileProtocolFriendly() {
  return {
    name: 'soar-file-protocol-friendly',
    enforce: 'post',
    transformIndexHtml(html) {
      return html
        .replace(/<script type="module" crossorigin /g, '<script defer ')
        .replace(/<link rel="stylesheet" crossorigin /g, '<link rel="stylesheet" ');
    },
  };
}

export default defineConfig({
  base: './',
  plugins: [tailwindcss(), fileProtocolFriendly()],
  build: {
    outDir: 'dist',
    emptyOutDir: true,
    modulePreload: false,
    cssCodeSplit: false,
    rollupOptions: {
      output: { format: 'iife', inlineDynamicImports: true },
    },
  },
  test: {
    environment: 'jsdom',
    setupFiles: ['tests/unit/setup.js'],
    include: ['tests/unit/**/*.test.{js,mjs}'],
    exclude: [...configDefaults.exclude, 'e2e/**'],
  },
});

