import puppeteer from 'puppeteer'
const browser = await puppeteer.launch({ headless: 'new', executablePath: '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', args: ['--no-sandbox', '--use-angle=metal', '--enable-unsafe-swiftshader'] })
const page = await browser.newPage()
await page.setViewport({ width: 1280, height: 720 })
await page.goto('http://localhost:3040/?show=weapon&wpose=hip', { waitUntil: 'domcontentloaded', timeout: 60000 })
await new Promise((r) => setTimeout(r, 2500))
const v = await page.evaluate(() => {
  const w = window.__G.weapon
  const r = w.root
  return { pos: [r.position.x, r.position.y, r.position.z], rot: [r.rotation.x, r.rotation.y, r.rotation.z], order: r.rotation.order, cam: window.__G.camera ? [window.__G.camera.position.x, window.__G.camera.position.y, window.__G.camera.position.z] : null }
})
console.log(JSON.stringify(v))
await browser.close()
