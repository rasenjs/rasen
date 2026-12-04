import { defineConfig } from 'tsup'

export default defineConfig({
  entry: ['src/index.ts', 'src/aot/index.ts', 'src/jsx-runtime.ts'],
  format: ['cjs', 'esm'],
  dts: true,
  splitting: false,
  sourcemap: true,
  clean: true,
  // Babel is CJS and pulls in `debug`, which does a dynamic `require('tty')`.
  // Bundling it into an ESM file breaks that require, so the compiler's
  // dependencies stay external and are resolved from node_modules at runtime.
  external: ['@babel/parser', '@babel/traverse', '@babel/types', '@babel/generator']
})
