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

async function click(page, sel) {
  await page.evaluate((s) => {
    const el = document.querySelector(s)
    if (!el) throw new Error('missing ' + s)
    el.click()
  }, sel)
  await new Promise((r) => setTimeout(r, 250))
}

async function panelInfo(page) {
  return page.evaluate(() => {
    const panel = document.querySelector('.panel')
    const menu = document.querySelector('.menu')
    const q = (s) => document.querySelector(s)
    return {
      panelHidden: panel?.hidden,
      panelOpenClass: menu?.classList.contains('panel-open'),
      tabs: [...document.querySelectorAll('.tab')].map((t) => ({
        tab: t.dataset.tab,
        sel: t.getAttribute('aria-selected'),
      })),
      panes: [...document.querySelectorAll('.panel-b')].map((p) => ({
        pane: p.dataset.pane,
        hidden: p.hidden,
      })),
      quality: [...document.querySelectorAll('.seg button[data-q]')].map((b) => ({
        q: b.dataset.q,
        pressed: b.getAttribute('aria-pressed'),
      })),
      sens: q('#s-sens')?.value,
      sensOut: q('[data-o="sens"]')?.textContent,
      vol: q('#s-vol')?.value,
      volOut: q('[data-o="vol"]')?.textContent,
      fov: q('#s-fov')?.value,
      fovOut: q('[data-o="fov"]')?.textContent,
      invert: q('[data-act="invert"]')?.getAttribute('aria-pressed'),
      invertText: q('[data-act="invert"] span')?.textContent,
      fsHidden: q('[data-row="fs"]')?.hidden,
      fsText: q('#fs-t')?.textContent,
      qnote: q('[data-f="qnote"]')?.textContent,
      controlsText: q('[data-pane="controls"]')?.innerText,
      activeEl: document.activeElement?.tagName + '.' + document.activeElement?.className,
    }
  })
}

for (const [name, page] of [['PORT', port], ['ORIG', orig]]) {
  console.log('=====', name, '=====')
  await click(page, '[data-act="settings"]')
  console.log('settings panel:', JSON.stringify(await panelInfo(page), null, 1))
  await click(page, '[data-tab="controls"]')
  console.log('controls tab:', JSON.stringify(await panelInfo(page), null, 1))
  await click(page, '[data-act="close-panel"]')
  console.log('closed:', JSON.stringify(await panelInfo(page), null, 1))
}

await browser.close()
