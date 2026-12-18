import puppeteer from 'puppeteer'
const browser = await puppeteer.launch({ headless: 'new', executablePath: '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', args: ['--no-sandbox', '--use-angle=metal', '--enable-unsafe-swiftshader'] })
const page = await browser.newPage()
await page.setViewport({ width: 1280, height: 720 })
await page.evaluateOnNewDocument(() => {
  const orig = WebGL2RenderingContext.prototype.uniform3fv
  WebGL2RenderingContext.prototype.uniform3fv = function (loc, v) {
    try {
      const name = this.getUniformLocation ? null : null
    } catch {}
    return orig.call(this, loc, v)
  }
  const origGet = WebGL2RenderingContext.prototype.getUniformLocation
  WebGL2RenderingContext.prototype.getUniformLocation = function (prog, name) {
    const loc = origGet.call(this, prog, name)
    if (loc && (name === 'u_envIrrC' || name === 'u_envIrrA' || name === 'u_envIrrB' || name === 'u_envSky' || name === 'u_envHorizon' || name === 'u_envGround' || name === 'u_tint' || name === 'u_roughness' || name === 'u_metalness' || name === 'u_envIntensity')) {
      window.__locs = window.__locs || []
      window.__locs.push({ name, loc })
    }
    return loc
  }
  const origU3 = WebGL2RenderingContext.prototype.uniform3fv
  WebGL2RenderingContext.prototype.uniform3fv = function (loc, v) {
    if (window.__locs) for (const e of window.__locs) if (e.loc === loc) (window.__vals = window.__vals || {})[e.name] = Array.from(v)
    return origU3.call(this, loc, v)
  }
  const origU1 = WebGL2RenderingContext.prototype.uniform1f
  WebGL2RenderingContext.prototype.uniform1f = function (loc, v) {
    if (window.__locs) for (const e of window.__locs) if (e.loc === loc) (window.__vals = window.__vals || {})[e.name] = v
    return origU1.call(this, loc, v)
  }
})
await page.goto('http://localhost:3019/?show=weapon&wpose=side', { waitUntil: 'domcontentloaded', timeout: 60000 })
await new Promise((r) => setTimeout(r, 2500))
console.log(JSON.stringify(await page.evaluate(() => window.__vals), null, 1))
await browser.close()
