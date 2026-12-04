/**
 * @rasenjs/compiler — JSX static-hoisting compiler for Rasen.
 *
 * Bundler-agnostic: unplugin factory covers vite/webpack/rspack/esbuild;
 * `@rasenjs/compiler/babel` covers Metro / React Native.
 */

export {
  DEFAULT_INTRINSIC_TAGS,
  compileModule,
  transformProgram,
  type CompilerOptions,
  type CompileModuleResult,
} from './core'
export {
  rasenCompile,
  transformModule,
  type RasenCompilerPluginOptions,
} from './unplugin'
export { transformJsxExpressions } from './jsx-transform'
export { eliminateJsx, eliminateJsxFromFile } from './eliminate-jsx'
export { transformStructural, type StructuralTransformOptions } from './structural'
export { injectHmr, usesCom, hasHmrWrapping } from './hmr'

export {
  buildTemplateLiteral,
  call,
  collectCellDeps,
  collectCellWrites,
  erase,
  id,
  iife,
  inlineHelpers,
  mapChildren,
  member,
  normaliseExpression,
  numericLiteral,
  staticString,
  templateFormat,
  type EraseResult,
} from './erase'
