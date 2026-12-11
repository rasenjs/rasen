import { defineConfig } from 'vite'

export default defineConfig({
  resolve: {
    alias: [
      // Directory aliases (not `.../index.ts`) so subpath imports such as
      // `@rasenjs/core/utils` resolve instead of being concatenated onto the
      // entry file. Longest prefix first: `@rasenjs/router/components` must win
      // over `@rasenjs/router`.
      {
        find: '@rasenjs/router/components',
        replacement: new URL('../../packages/router/src/components', import.meta.url).pathname,
      },
      {
        find: '@rasenjs/reactive-signals',
        replacement: new URL('../../packages/reactive-signals/src/index.ts', import.meta.url).pathname,
      },
      {
        // Directory, so `@rasenjs/core/utils` maps onto `src/utils/index.ts`.
        find: '@rasenjs/core',
        replacement: new URL('../../packages/core/src', import.meta.url).pathname,
      },
      {
        find: '@rasenjs/dom',
        replacement: new URL('../../packages/dom/src', import.meta.url).pathname,
      },
      {
        find: '@rasenjs/router',
        replacement: new URL('../../packages/router/src/index.ts', import.meta.url).pathname,
      },
    ],
    dedupe: ['@rasenjs/core']
  },
  optimizeDeps: {
    exclude: ['@rasenjs/core', '@rasenjs/dom', '@rasenjs/reactive-signals', '@rasenjs/router']
  },
  server: {
    port: 3001,
    open: true
  }
})
