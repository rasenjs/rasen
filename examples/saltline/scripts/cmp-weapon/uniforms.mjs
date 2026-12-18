import puppeteer from 'puppeteer'
const browser = await puppeteer.launch({ headless: 'new', executablePath: '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', args: ['--no-sandbox', '--use-angle=metal', '--enable-unsafe-swiftshader'] })
const page = await browser.newPage()
await page.setViewport({ width: 1280, height: 720 })
await page.evaluateOnNewDocument(() => {
  window.__u = []
  const proto = WebGL2RenderingContext.prototype
  const origGet = proto.getUniformLocation
  proto.getUniformLocation = function (prog, name) {
    const loc = origGet.call(this, prog, name)
    if (loc && (name === 'u_tint' || name === 'u_tintMode' || name === 'u_roughness' || name === 'u_metalness' || name === 'u_envIntensity')) {
      loc.__name = name
    }
    return loc
  }
  const orig3fv = proto.uniform3fv
  proto.uniform3fv = function (loc, v) {
    if (loc && loc.__name && window.__u.length < 40) window.__u.push([loc.__name, Array.from(v)])
    return orig3fv.call(this, loc, v)
  }
  const orig1f = proto.uniform1f
  proto.uniform1f = function (loc, v) {
    if (loc && loc.__name && window.__u.length < 40) window.__u.push([loc.__name, v])
    return orig1f.call(this, loc, v)
  }
})
await page.goto('http://localhost:3019/?show=weapon&wpose=side', { waitUntil: 'domcontentloaded', timeout: 60000 })
await new Promise((r) => setTimeout(r, 2500))
const u = await page.evaluate(() => window.__u)
console.log(JSON.stringify(u))
await browser.close()
