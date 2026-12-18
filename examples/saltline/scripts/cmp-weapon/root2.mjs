import puppeteer from 'puppeteer'
const browser = await puppeteer.launch({ headless: 'new', executablePath: '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', args: ['--no-sandbox', '--use-angle=metal', '--enable-unsafe-swiftshader'] })
const page = await browser.newPage()
await page.setViewport({ width: 1280, height: 720 })
await page.goto('http://localhost:3019/?show=weapon&wpose=hip', { waitUntil: 'domcontentloaded', timeout: 60000 })
await new Promise((r) => setTimeout(r, 2500))
const v = await page.evaluate(() => {
  const r = window.__rig.root.value
  return { pos: [r.x, r.y, r.z], rot: [r.rx, r.ry, r.rz] }
})
console.log(JSON.stringify(v))
await browser.close()
