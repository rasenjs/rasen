import puppeteer from 'puppeteer'
const browser = await puppeteer.launch({ headless: 'new', executablePath: '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', args: ['--no-sandbox', '--use-angle=metal', '--enable-unsafe-swiftshader'] })
const page = await browser.newPage()
await page.setViewport({ width: 1280, height: 720 })
await page.evaluateOnNewDocument(() => {
  const orig = WebGL2RenderingContext.prototype.shaderSource
  WebGL2RenderingContext.prototype.shaderSource = function (shader, src) {
    if (src.includes('vColor') && src.includes('a_position')) window.__vert = src
    return orig.call(this, shader, src)
  }
})
await page.goto('http://localhost:3019/?show=weapon&wpose=lower&post=0', { waitUntil: 'domcontentloaded', timeout: 60000 })
await new Promise((r) => setTimeout(r, 2500))
console.log(await page.evaluate(() => window.__vert || 'none'))
await browser.close()
