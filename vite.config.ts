// The renderer build (web -> dist/renderer, Tauri's frontendDist).
// The page is plain Vite; nothing else is built here.
// The preload is bundled by tauri/build.mjs.
import { resolve } from 'path'
import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'
import { dockviewFilePopout } from './vite/dockviewFilePopout'
import { dockviewSubpixelOverflow } from './vite/dockviewSubpixelOverflow'

export default defineConfig({
  root: resolve('web'),
  // The .env files (VITE_SUPABASE_* from the release workflow) sit at the repo root,
  // not under root (web), where Vite would look by default.
  envDir: resolve('.'),
  resolve: {
    alias: {
      '@': resolve('web/src')
    }
  },
  // dockviewFilePopout: see the file. Without it ⌘⇧O does nothing in the packaged
  // app, which loads its renderer from file://.
  // dockviewSubpixelOverflow: no false tab overflow dropdown under WebKit rounding.
  plugins: [react(), tailwindcss(), dockviewFilePopout(), dockviewSubpixelOverflow()],
  build: {
    outDir: resolve('dist/renderer'),
    emptyOutDir: true,
    rollupOptions: {
      // popout.html: dockview opens a pop-out group into its own document at
      // '/popout.html'. pet.html: the pet window (frameless, transparent) loads by path.
      input: {
        index: resolve('web/index.html'),
        popout: resolve('web/popout.html'),
        pet: resolve('web/pet.html')
      }
    }
  },
  worker: {
    format: 'es'
  }
})
