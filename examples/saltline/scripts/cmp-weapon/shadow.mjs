import puppeteer from 'puppeteer'
const browser = await puppeteer.launch({ headless: 'new', executablePath: '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', args: ['--no-sandbox', '--use-angle=metal', '--enable-unsafe-swiftshader'] })
const page = await browser.newPage()
await page.setViewport({ width: 1280, height: 720 })
await page.evaluateOnNewDocument(() => {
  const origGet = WebGL2RenderingContext.prototype.getUniformLocation
  WebGL2RenderingContext.prototype.getUniformLocation = function (prog, name) {
    const loc = origGet.call(this, prog, name)
    if (loc && (name === 'u_useShadow' || name === 'u_shadowMatrix' || name === 'u_shadowMap')) {
      window.__locs = window.__locs || []
      window.__locs.push({ name, loc })
    }
    return loc
  }
  const origU1 = WebGL2RenderingContext.prototype.uniform1f
  WebGL2RenderingContext.prototype.uniform1f = function (loc, v) {
    if (window.__locs) for (const e of window.__locs) if (e.loc === loc) (window.__vals = window.__vals || {})[e.name] = v
    return origU1.call(this, loc, v)
  }
  const origU1i = WebGL2RenderingContext.prototype.uniform1i
  WebGL2RenderingContext.prototype.uniform1i = function (loc, v) {
    if (window.__locs) for (const e of window.__locs) if (e.loc === loc) (window.__vals = window.__vals || {})[e.name] = v
    return origU1i.call(this, loc, v)
  }
  const origM4 = WebGL2RenderingContext.prototype.uniformMatrix4fv
  WebGL2RenderingContext.prototype.uniformMatrix4fv = function (loc, t, v) {
    if (window.__locs) for (const e of window.__locs) if (e.loc === loc) (window.__vals = window.__vals || {})[e.name] = Array.from(v).slice(0, 4)
    return origM4.call(this, loc, t, v)
  }
})
await page.goto('http://localhost:3019/?show=weapon&wpose=lower&post=0', { waitUntil: 'domcontentloaded', timeout: 60000 })
await new Promise((r) => setTimeout(r, 2500))
console.log(JSON.stringify(await page.evaluate(() => window.__vals), null, 1))
await browser.close()
