import puppeteer from 'puppeteer'
const browser = await puppeteer.launch({ headless: 'new', executablePath: '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', args: ['--no-sandbox', '--use-angle=metal', '--enable-unsafe-swiftshader'] })
const page = await browser.newPage()
await page.setViewport({ width: 1280, height: 720 })
for (const [label, url, expr] of [
  ['orig', 'http://localhost:3040/?show=weapon&wpose=side&shot=1', 'window.__G.render.stats().adapt'],
  ['port', 'http://localhost:3019/?show=weapon&wpose=side', 'window.__saltlinePost.readAdapt()'],
]) {
  await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 60000 })
  await new Promise((r) => setTimeout(r, 2500))
  const v = await page.evaluate(expr)
  console.log(label, JSON.stringify(v))
}
await browser.close()
