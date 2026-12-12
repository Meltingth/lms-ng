import {defineConfig} from 'vite';
import {resolve} from 'node:path';

// A separate entry keeps the TEST runtime and its origin policy untouched.
export default defineConfig({
  root: resolve(import.meta.dirname, 'gateway'),
  esbuild: {jsx:'automatic'},
  build: {outDir: resolve(import.meta.dirname,'dist-gateway'), emptyOutDir:true},
});
