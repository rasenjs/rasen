import puppeteer from 'puppeteer'
const url = process.argv[2] || 'http://127.0.0.1:3019/'
const out = process.argv[3] || '/tmp/salt-shot.png'
const wait = +(process.argv[4] || 2500)
const browser = await puppeteer.launch({
  headless: 'new',
  executablePath: '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  args: ['--no-sandbox', '--use-angle=metal', '--enable-unsafe-swiftshader'],
})
const page = await browser.newPage()
await page.setViewport({ width: 1280, height: 720 })
page.on('pageerror', (e) => console.log('[pageerror]', e.message.slice(0, 400)))
page.on('console', (m) => { if (m.type() === 'error') console.log('[console]', m.text().slice(0, 300)) })
await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 60000 })
await new Promise((r) => setTimeout(r, wait))
const stats = await page.evaluate(() => ({ frames: window.__frames, ready: window.__ready, fatal: window.__fatal, errors: window.__errors }))
console.log('stats', JSON.stringify(stats))
await page.screenshot({ path: out })
console.log('shot saved', out)
await browser.close()
