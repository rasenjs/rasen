/**
 * Compare the WebGL and WebGPU backends of Saltline.
 *
 *   node examples/saltline/scripts/compare-backends.mjs [query] [waitMs]
 *
 * Loads the same query string twice — once with `renderer=webgl2` and once
 * with `renderer=webgpu` — diffs the two screenshots (pixelmatch, threshold
 * 0.1) and reports the frame rate of each backend over a short window.
 *
 * The query is appended to the dev-server URL (`PORT` env or 3019).
 */
import fs from 'node:fs'
import puppeteer from 'puppeteer'
import { PNG } from 'pngjs'
import pixelmatch from 'pixelmatch'

const query = process.argv[2] ?? '?show=ground'
const wait = +(process.argv[3] ?? 5000)
const base = `http://localhost:${process.env.PORT ?? 3019}`

async function capture(backend) {
  const browser = await puppeteer.launch({
    headless: 'new',
    executablePath: '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    args: ['--no-sandbox', '--use-angle=metal', '--enable-unsafe-webgpu', '--enable-features=Vulkan'],
  })
  const page = await browser.newPage()
  await page.setViewport({ width: 1280, height: 720 })
  const errors = []
  page.on('pageerror', (e) => errors.push(`pageerror: ${e.message.slice(0, 300)}`))
  page.on('console', (m) => {
    if (m.type() === 'error') errors.push(`console: ${m.text().slice(0, 300)}`)
  })
  const sep = query.includes('?') ? '&' : '?'
  const url = `${base}/${query}${sep}renderer=${backend}`
  await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 60000 })
  await new Promise((r) => setTimeout(r, wait))
  const fps = await page.evaluate(
    () =>
      new Promise((resolve) => {
        let n = 0
        const t0 = performance.now()
        const tick = () => {
          n++
          if (performance.now() - t0 < 3000) requestAnimationFrame(tick)
          else resolve(n / ((performance.now() - t0) / 1000))
        }
        requestAnimationFrame(tick)
      }),
  )
  const shot = await page.screenshot({ encoding: 'binary' })
  const info = await page.evaluate(() => ({
    backend: globalThis.__saltlineBackend ?? null,
    frames: window.__frames ?? null,
    ready: window.__ready ?? null,
    fatal: window.__fatal ?? null,
    errors: window.__errors ?? [],
  }))
  await browser.close()
  return { fps, shot, errors, info }
}

const gl = await capture('webgl2')
const gpu = await capture('webgpu')

fs.writeFileSync('/tmp/compare-webgl.png', gl.shot)
fs.writeFileSync('/tmp/compare-webgpu.png', gpu.shot)

function diff(a, b) {
  const A = PNG.sync.read(a)
  const B = PNG.sync.read(b)
  if (A.width !== B.width || A.height !== B.height) return { error: 'size mismatch' }
  const out = new PNG({ width: A.width, height: A.height })
  const mismatched = pixelmatch(A.data, B.data, out.data, A.width, A.height, { threshold: 0.1 })
  let sum = 0
  for (let i = 0; i < A.data.length; i += 4) {
    sum += Math.abs(A.data[i] - B.data[i]) + Math.abs(A.data[i + 1] - B.data[i + 1]) + Math.abs(A.data[i + 2] - B.data[i + 2])
  }
  return {
    mismatched,
    mismatchPct: +((mismatched / (A.width * A.height)) * 100).toFixed(2),
    meanAbsError: +(sum / ((A.data.length / 4) * 3)).toFixed(2),
  }
}

const d = diff(gl.shot, gpu.shot)
console.log(
  JSON.stringify(
    {
      query,
      webgl: { fps: +gl.fps.toFixed(1), backend: gl.info.backend, errors: gl.errors.length },
      webgpu: { fps: +gpu.fps.toFixed(1), backend: gpu.info.backend, errors: gpu.errors.length },
      diff: d,
      errors: { webgl: gl.errors.slice(0, 5), webgpu: gpu.errors.slice(0, 5) },
    },
    null,
    2,
  ),
)
