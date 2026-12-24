import { resolve } from 'path'
import { defineConfig } from 'vitest/config'

// Unit tests are the ones under src. e2e/ belongs to Playwright, which launches
// a real app — running those under vitest picks up `test()` from the
// wrong runner and fails in a way that says nothing about the code.
export default defineConfig({
  resolve: {
    // The same '@' the renderer uses (vite.config.ts), so shadcn/ui files that
    // import '@/lib/utils' load under test too.
    alias: {
      '@': resolve('web/src')
    }
  },
  test: {
    // Monaco only publishes a browser ESM entry. Resolve it for vi.mock in Node.
    alias: [{ find: /^monaco-editor$/, replacement: resolve('node_modules/monaco-editor/esm/vs/editor/editor.main.js') }],
    // scripts/lib holds the pure halves of dev scripts (token-audit), tested here.
    include: ['web/src/**/*.test.ts', 'web/src/**/*.test.tsx', 'scripts/lib/**/*.test.mjs']
  }
})
