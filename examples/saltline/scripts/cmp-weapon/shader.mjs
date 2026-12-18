import puppeteer from 'puppeteer'
const browser = await puppeteer.launch({ headless: 'new', executablePath: '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', args: ['--no-sandbox', '--use-angle=metal', '--enable-unsafe-swiftshader'] })
const page = await browser.newPage()
await page.setViewport({ width: 1280, height: 720 })
await page.evaluateOnNewDocument(() => {
  const orig = WebGL2RenderingContext.prototype.shaderSource
  WebGL2RenderingContext.prototype.shaderSource = function (shader, src) {
    if (src.includes('vColor')) {
      window.__frag = src
    }
    return orig.call(this, shader, src)
  }
})
await page.goto('http://localhost:3019/?show=weapon&wpose=side', { waitUntil: 'domcontentloaded', timeout: 60000 })
await new Promise((r) => setTimeout(r, 2500))
const frag = await page.evaluate(() => window.__frag || 'none')
console.log(frag.slice(frag.indexOf("void main")))
await browser.close()
