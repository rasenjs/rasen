/**
 * Generate `packages/dom/src/components/elements.ts` from the canonical
 * `HTML_TAGS` list in `@rasenjs/core`.
 *
 * The named exports (`div`, `span`, …) have to be static for tree-shaking and
 * for the compiler's auto-import bindings, so they cannot be built in a loop
 * at runtime. Generating the file keeps the two lists from drifting: adding a
 * tag to `HTML_TAGS` and running this script is the whole change.
 *
 * Usage:
 *   node scripts/generate-dom-elements.mjs          # write the file
 *   node scripts/generate-dom-elements.mjs --check  # fail if it is stale
 */

import { readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const tagsPath = join(root, 'packages/core/src/html-tags.ts')
const outPath = join(root, 'packages/dom/src/components/elements.ts')

const source = readFileSync(tagsPath, 'utf8')
const arrayMatch = source.match(/export const HTML_TAGS = \[([\s\S]*?)\] as const/)
if (!arrayMatch) {
  console.error('generate-dom-elements: could not find HTML_TAGS in', tagsPath)
  process.exit(1)
}

const tags = [...arrayMatch[1].matchAll(/'([^']+)'/g)].map((match) => match[1])
if (tags.length === 0) {
  console.error('generate-dom-elements: HTML_TAGS is empty')
  process.exit(1)
}

const generated = `/**
 * DOM element factories — GENERATED from \`HTML_TAGS\` in @rasenjs/core.
 *
 * Do not edit by hand. Add the tag to \`packages/core/src/html-tags.ts\` and run
 * \`yarn generate:dom-elements\`; the compiler, the JSX runtimes and these
 * exports all read the same list.
 */

import { tag } from './element'
import { HTML_TAGS } from '@rasenjs/core/html-tags'

${tags.map((name) => `export const ${name} = tag('${name}')`).join('\n')}

// ============================================================================
// 可静态提升的内置标签清单
//
// 编译器（@rasenjs/compiler）据此判断一个 JSX 标签能否做静态提升：
// 标签名 ∈ INTRINSIC_TAGS → 宿主内置标签 → 可提升为 template；
// 否则 → 组件（div/rect/自定义元素都走组件路径，不靠大小写区分）。
// ============================================================================
// The tag list lives in @rasenjs/core: the compiler and the JSX runtimes need
// the same set to agree on what a \`template()\` element is, and three copies
// drift. Re-exported here so existing imports keep working.
export { HTML_TAGS as INTRINSIC_TAGS } from '@rasenjs/core/html-tags'

export type IntrinsicTag = (typeof HTML_TAGS)[number]
`

const check = process.argv.includes('--check')
if (check) {
  const current = readFileSync(outPath, 'utf8')
  if (current !== generated) {
    console.error('generate-dom-elements: elements.ts is stale — run `yarn generate:dom-elements`')
    process.exit(1)
  }
  console.log('generate-dom-elements: up to date')
} else {
  writeFileSync(outPath, generated)
  console.log(`generate-dom-elements: wrote ${tags.length} tags to ${outPath}`)
}
