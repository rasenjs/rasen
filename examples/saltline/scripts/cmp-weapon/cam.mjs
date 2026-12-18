import puppeteer from 'puppeteer'
const browser = await puppeteer.launch({ headless: 'new', executablePath: '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', args: ['--no-sandbox', '--use-angle=metal', '--enable-unsafe-swiftshader'] })
const page = await browser.newPage()
await page.setViewport({ width: 1280, height: 720 })
await page.goto('http://localhost:3040/?show=weapon&wpose=hip', { waitUntil: 'domcontentloaded', timeout: 60000 })
await new Promise((r) => setTimeout(r, 2500))
console.log('orig', JSON.stringify(await page.evaluate(() => {
  const c = window.__G.camera
  return { q: [c.quaternion.x, c.quaternion.y, c.quaternion.z, c.quaternion.w], rot: [c.rotation.x, c.rotation.y, c.rotation.z], order: c.rotation.order, fov: c.fov }
})))
await page.goto('http://localhost:3019/?show=weapon&wpose=hip', { waitUntil: 'domcontentloaded', timeout: 60000 })
await new Promise((r) => setTimeout(r, 2500))
console.log('port', JSON.stringify(await page.evaluate(() => window.__camEuler)))
await browser.close()
