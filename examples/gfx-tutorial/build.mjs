#!/usr/bin/env node
/**
 * Assemble the tutorial sources into a single self-contained index.html.
 *
 * Usage: node examples/gfx-tutorial/build.mjs
 */
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const here = path.dirname(fileURLToPath(import.meta.url))
const src = path.join(here, 'src')

const read = (p) => fs.readFileSync(p, 'utf8')

const shell = read(path.join(src, 'shell.html'))
const styles = read(path.join(src, 'styles.css'))
const core = read(path.join(src, 'core.js'))
const boot = read(path.join(src, 'boot.js'))

const chapterDir = path.join(src, 'chapters')
const chapterFiles = fs
  .readdirSync(chapterDir)
  .filter((f) => f.endsWith('.js'))
  .sort()

const chapters = chapterFiles
  .map((f) => `/* ===== ${f} ===== */\n${read(path.join(chapterDir, f))}`)
  .join('\n\n')

const html = shell
  .replace('/*__STYLES__*/', () => styles)
  .replace('/*__CORE__*/', () => core)
  .replace('/*__CHAPTERS__*/', () => chapters)
  .replace('/*__BOOT__*/', () => boot)

const out = path.join(here, 'index.html')
fs.writeFileSync(out, html)

// Static deploy output (gitignored): only the single self-contained page.
const distDir = path.join(here, 'dist')
fs.mkdirSync(distDir, { recursive: true })
fs.writeFileSync(path.join(distDir, 'index.html'), html)

console.log(`Built ${path.relative(process.cwd(), out)} (${(html.length / 1024).toFixed(1)} KB, ${chapterFiles.length} chapters)`)
console.log(`Built ${path.relative(process.cwd(), path.join(distDir, 'index.html'))}`)
