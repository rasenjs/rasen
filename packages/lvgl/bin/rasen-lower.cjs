#!/usr/bin/env node
/**
 * rasen-lower — lower a Rasen `.tsx` module to plain TypeScript.
 *
 * Usage:
 *   rasen-lower <entry.tsx> [-o out.ts]
 *   rasen-lower check <entry.tsx>
 *
 * This is the whole of Rasen's contribution to the single-artifact pipeline.
 * The output is ordinary TypeScript that FireflyTS compiles to RISC-V: the
 * component tree has become a sequence of LVGL calls, and every LVGL call is a
 * `declare function` extern the linker resolves against `liblvgl.a`.
 *
 * There is no second artifact and no C ABI between two compilers. One `.tsx`
 * in, one `.S` out.
 */

/* eslint-disable @typescript-eslint/no-var-requires */
const fs = require('node:fs')
const path = require('node:path')

async function loadLower() {
  const mod = await import('../dist/aot/index.js')
  return mod
}

function usage() {
  console.error(`rasen-lower — lower a Rasen .tsx module to plain TypeScript

Usage:
  rasen-lower <entry.tsx> [-o <out.ts>]
  rasen-lower check <entry.tsx>

Options:
  -o, --out <file>   output path (default: <entry>.lowered.ts)
  --no-hoist         emit the reference binding forms (closure + bindText)
                     instead of the cheap ones (bindInt / setText)
  -h, --help         show this message
`)
}

function formatDiagnostic(d) {
  const where = d.line ? `${d.line}:${(d.column ?? 0) + 1}` : '?'
  return `${where}  ${d.severity}  ${d.message}`
}

async function main(argv) {
  const args = argv.slice(2)
  if (args.length === 0 || args[0] === '-h' || args[0] === '--help') {
    usage()
    return args.length === 0 ? 1 : 0
  }

  let command = 'build'
  let entry = args[0]
  if (args[0] === 'check') {
    command = 'check'
    entry = args[1]
  }
  if (!entry) {
    console.error('missing entry file')
    usage()
    return 1
  }

  let outPath = null
  let hoist = true
  for (let i = 1; i < args.length; i++) {
    if (args[i] === '-o' || args[i] === '--out') outPath = args[++i]
    else if (args[i] === '--no-hoist') hoist = false
  }

  const source = fs.readFileSync(entry, 'utf8')
  const { lowerToTs } = await loadLower()
  const result = lowerToTs(source, { filename: path.resolve(entry), hoist })

  for (const d of result.diagnostics) console.error(formatDiagnostic(d))

  const errors = result.diagnostics.filter((d) => d.severity === 'error')
  if (errors.length > 0) {
    console.error(`\n${errors.length} error(s); no output written`)
    return 1
  }

  if (command === 'check') {
    console.log(`ok: ${result.components.length} components, ${result.widgetCount} widgets`)
    return 0
  }

  const target = outPath ?? entry.replace(/\.tsx$/, '.lowered.ts')
  fs.writeFileSync(target, result.code)
  console.log(
    `wrote ${target} (${result.components.length} components, ${result.widgetCount} widgets)`
  )

  // The style tables are a separate translation unit: they are C, they include
  // lvgl.h, and they land in .rodata. The TS side only holds their indices.
  if (result.stylesC) {
    const stylesPath = target.replace(/\.ts$/, '.styles.c')
    fs.writeFileSync(stylesPath, result.stylesC)
    console.log(`wrote ${stylesPath} (static style tables)`)
  }
  return 0
}

main(process.argv).then(
  (code) => process.exit(code),
  (err) => {
    console.error(err)
    process.exit(1)
  }
)
