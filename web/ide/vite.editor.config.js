import { defineConfig } from 'vite'
import studioConfig from './vite.config.js'

// Share grammar selection and optional &ND support with Studio. Keep worker
// URLs relative to the module so hosts can serve the folder at any path.
export default defineConfig(async env => ({
  ...await studioConfig(env),
  base: './',
  build: {
    outDir: 'dist/editor',
    lib: { entry: 'editor.js', formats: ['es'], fileName: 'aeon-editor', cssFileName: 'aeon-editor' }
  }
}))
