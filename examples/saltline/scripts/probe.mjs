import puppeteer from 'puppeteer'
const browser = await puppeteer.launch({
  headless: 'new',
  executablePath: '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  args: ['--no-sandbox', '--use-angle=metal'],
})
const page = await browser.newPage()
page.on('pageerror', (e) => console.log('[pageerror]', e.message.slice(0, 300)))
page.on('console', (m) => console.log('[console]', m.type(), m.text().slice(0, 300)))
await page.goto('http://localhost:3019/', { waitUntil: 'domcontentloaded' })
await new Promise((r) => setTimeout(r, 3000))
const out = await page.evaluate(() => {
  const mats = window.__G.materials
  const spec = mats.getMaterial('asphalt')
  const bytes = spec.set.albedo.bytes
  let sum = [0, 0, 0, 0]
  for (let i = 0; i < bytes.length; i += 4) { sum[0] += bytes[i]; sum[1] += bytes[i+1]; sum[2] += bytes[i+2]; sum[3] += bytes[i+3] }
  const n = bytes.length / 4
  return {
    stats: mats.bakeStats(),
    size: spec.set.size,
    tile: spec.set.tile,
    albedoMean: sum.map((s) => Math.round(s / n)),
    firstBytes: Array.from(bytes.slice(0, 16)),
    ormFirst: Array.from(spec.set.orm.bytes.slice(0, 16)),
    normalFirst: Array.from(spec.set.normal.bytes.slice(0, 16)),
  }
})
console.log(JSON.stringify(out, null, 1))
await browser.close()
