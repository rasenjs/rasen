import puppeteer from 'puppeteer'

const browser = await puppeteer.launch({
  headless: 'new',
  executablePath: '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  args: ['--no-sandbox', '--use-angle=metal', '--enable-unsafe-swiftshader'],
})

const page = await browser.newPage()
await page.setViewport({ width: 1280, height: 720 })
page.on('pageerror', (e) => console.log('[pageerror]', e.message.slice(0, 400)))
page.on('console', (m) => {
  if (m.type() === 'error') console.log('[console]', m.text().slice(0, 300))
})
await page.goto('http://localhost:3019/?noaudio', { waitUntil: 'domcontentloaded', timeout: 60000 })
await new Promise((r) => setTimeout(r, 2500))

const info = () =>
  page.evaluate(() => {
    const g = window.__G
    const q = (s) => document.querySelector(s)
    return {
      settings: g?.menus?.settings,
      inputSens: g?.input?.sensitivity,
      inputInvert: g?.input?.invertY,
      playerFov: g?.player?.baseFov,
      quality: g?.quality?.name,
      ls: localStorage.getItem('saltline.settings.v1'),
      ui: {
        sens: q('#s-sens')?.value,
        sensOut: q('[data-o="sens"]')?.textContent,
        vol: q('#s-vol')?.value,
        volOut: q('[data-o="vol"]')?.textContent,
        fov: q('#s-fov')?.value,
        fovOut: q('[data-o="fov"]')?.textContent,
        invert: q('[data-act="invert"]')?.getAttribute('aria-pressed'),
        invertText: q('[data-act="invert"] span')?.textContent,
        qPressed: [...document.querySelectorAll('.seg button[data-q]')].map((b) => b.dataset.q + ':' + b.getAttribute('aria-pressed')),
        qnote: q('[data-f="qnote"]')?.textContent,
      },
    }
  })

await page.evaluate(() => document.querySelector('[data-act="settings"]').click())
await new Promise((r) => setTimeout(r, 200))
console.log('initial:', JSON.stringify(await info(), null, 1))

// Change sens via input event
await page.evaluate(() => {
  const el = document.querySelector('#s-sens')
  el.value = '2.5'
  el.dispatchEvent(new Event('input', { bubbles: true }))
})
await new Promise((r) => setTimeout(r, 150))
console.log('after sens:', JSON.stringify(await info(), null, 1))

// Change volume
await page.evaluate(() => {
  const el = document.querySelector('#s-vol')
  el.value = '35'
  el.dispatchEvent(new Event('input', { bubbles: true }))
})
await new Promise((r) => setTimeout(r, 150))
console.log('after vol:', JSON.stringify(await info(), null, 1))

// Change fov
await page.evaluate(() => {
  const el = document.querySelector('#s-fov')
  el.value = '88'
  el.dispatchEvent(new Event('input', { bubbles: true }))
})
await new Promise((r) => setTimeout(r, 150))
console.log('after fov:', JSON.stringify(await info(), null, 1))

// Toggle invert
await page.evaluate(() => document.querySelector('[data-act="invert"]').click())
await new Promise((r) => setTimeout(r, 150))
console.log('after invert:', JSON.stringify(await info(), null, 1))

// Quality low
await page.evaluate(() => document.querySelector('.seg button[data-q="low"]').click())
await new Promise((r) => setTimeout(r, 150))
console.log('after quality low:', JSON.stringify(await info(), null, 1))

// Close panel, reopen, check values persist in UI
await page.evaluate(() => document.querySelector('[data-act="close-panel"]').click())
await new Promise((r) => setTimeout(r, 150))
await page.evaluate(() => document.querySelector('[data-act="settings"]').click())
await new Promise((r) => setTimeout(r, 200))
console.log('reopened:', JSON.stringify(await info(), null, 1))

// Reload and check persistence
await page.reload({ waitUntil: 'domcontentloaded' })
await new Promise((r) => setTimeout(r, 2500))
await page.evaluate(() => document.querySelector('[data-act="settings"]').click())
await new Promise((r) => setTimeout(r, 200))
console.log('after reload:', JSON.stringify(await info(), null, 1))

await browser.close()
