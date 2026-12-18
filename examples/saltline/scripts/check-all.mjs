import puppeteer from 'puppeteer'
const names = ['mats','level','backdrop','ground','fx','weapon','enemies','props','render','audio']
const browser = await puppeteer.launch({ headless: 'new', executablePath: '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', args: ['--no-sandbox','--use-angle=metal'] })
for (const name of names) {
  const page = await browser.newPage()
  await page.setViewport({ width: 960, height: 540 })
  const errors = []
  page.on('pageerror', (e) => errors.push(e.message.slice(0, 120)))
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text().slice(0, 120)) })
  try {
    await page.goto(`http://localhost:3019/?show=${name}`, { waitUntil: 'domcontentloaded', timeout: 30000 })
    await new Promise((r) => setTimeout(r, 3500))
    const stats = await page.evaluate(() => ({ frames: window.__frames, ready: window.__ready, fatal: window.__fatal, errors: window.__errors }))
    console.log(name.padEnd(9), JSON.stringify(stats), errors.length ? 'ERR: ' + errors.slice(0, 2).join(' | ') : 'ok')
  } catch (e) {
    console.log(name.padEnd(9), 'FAILED', e.message.slice(0, 100))
  }
  await page.close()
}
await browser.close()
