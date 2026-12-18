import puppeteer from 'puppeteer'

const browser = await puppeteer.launch({
  headless: 'new',
  executablePath: '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  args: ['--no-sandbox', '--use-angle=metal', '--enable-unsafe-swiftshader'],
})

async function open(url) {
  const page = await browser.newPage()
  await page.setViewport({ width: 1280, height: 720 })
  page.on('pageerror', (e) => console.log('[pageerror]', url, e.message.slice(0, 300)))
  page.on('console', (m) => {
    if (m.type() === 'error') console.log('[console]', url, m.text().slice(0, 300))
  })
  await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 60000 })
  await new Promise((r) => setTimeout(r, 3500))
  return page
}

const port = await open('http://localhost:3019/')
const orig = await open('http://localhost:3040/')

async function dump(page, label) {
  const info = await page.evaluate(() => {
    const ui = document.getElementById('ui')
    const menu = ui?.querySelector('.menu')
    const boot = document.getElementById('boot')
    const screens = [...(ui?.querySelectorAll('.m-screen') || [])].map((s) => ({
      s: s.dataset.s,
      display: getComputedStyle(s).display,
      opacity: getComputedStyle(s).opacity,
      vis: getComputedStyle(s).visibility,
      rect: s.getBoundingClientRect().toJSON(),
    }))
    return {
      menuClass: menu?.className,
      menuScreen: menu?.dataset.screen,
      screens,
      bootHidden: boot?.hidden,
      bootClass: boot?.className,
      titleText: ui?.querySelector('.m-title')?.innerText,
      locCard: ui?.querySelector('.loc-card')?.className,
      hudClass: ui?.querySelector('.hud')?.className,
      touchClass: ui?.querySelector('.touch')?.className,
      bodyClass: document.documentElement.className,
      state: window.__G?.game?.state,
    }
  })
  console.log('===', label, '===')
  console.log(JSON.stringify(info, null, 1))
}

await dump(port, 'PORT title')
await dump(orig, 'ORIG title')
await port.screenshot({ path: 'examples/saltline/scripts/port-title.png' })
await orig.screenshot({ path: 'examples/saltline/scripts/orig-title.png' })

await browser.close()
