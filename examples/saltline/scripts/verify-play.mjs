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

async function state(page) {
  return page.evaluate(() => {
    const g = window.__G
    const ui = document.getElementById('ui')
    const q = (s) => ui?.querySelector(s)
    return {
      state: g?.game?.state,
      menuScreen: q('.menu')?.dataset.screen,
      menuClass: q('.menu')?.className,
      hudClass: q('.hud')?.className,
      locCard: q('.loc-card')?.className,
      objective: q('.h-obj-t')?.textContent,
      objClass: q('.h-obj')?.className,
      relays: q('.h-relays b')?.textContent,
      relayPips: [...(q('.h-relays')?.querySelectorAll('i') || [])].map((i) => i.className),
      heading: q('.h-heading')?.textContent,
      tapeTransform: q('.h-tape')?.style.transform,
      promptClass: q('.h-prompt')?.className,
      promptKey: q('.h-key')?.textContent,
      promptLabel: q('.h-plabel')?.textContent,
      promptKeyClass: q('.h-key')?.className,
      commsClass: q('.comms')?.className,
      commsText: q('.comms-t')?.textContent,
      msgClass: q('.h-msg')?.className,
      msgText: q('.h-msg')?.textContent,
      hp: q('.h-hp-n')?.textContent,
      hpClass: q('.h-health')?.className,
      ammo: q('.h-ammo-n')?.textContent,
      reserve: q('.h-ammo-r')?.textContent,
      cue: q('.h-cue')?.textContent,
      cueClass: q('.h-cue')?.className,
      wname: q('.h-wname')?.textContent,
      pips: q('.h-pips')?.children.length,
      crossClass: q('.h-cross')?.className,
      marksClass: q('.h-marks')?.className,
      markers: [...(q('.h-cmarks')?.querySelectorAll('.h-cm') || [])].map((m) => ({
        cls: m.className,
        text: m.textContent,
        transform: m.style.transform,
      })),
      wmarkers: [...(q('.h-marks')?.querySelectorAll('.h-wm') || [])].map((m) => ({
        cls: m.className,
        text: m.textContent,
        transform: m.style.transform,
      })),
      lookMode: q('[data-f="lookmode"]')?.textContent,
      inputMode: g?.input?.mode,
      locked: g?.input?.locked,
      touch: g?.input?.touch,
      playerPos: g?.player ? { x: +g.player.pos.x.toFixed(2), y: +g.player.pos.y.toFixed(2), z: +g.player.pos.z.toFixed(2) } : null,
      yaw: g?.player ? +g.player.yaw.toFixed(3) : null,
      health: g?.player?.health,
      weapon: g?.weapon ? { ammo: g.weapon.ammo, reserve: g.weapon.reserve, state: g.weapon.state, name: g.weapon.name, magSize: g.weapon.magSize } : null,
      enemies: g?.enemies?.stats ? g.enemies.stats() : null,
    }
  })
}

async function click(page, sel) {
  await page.evaluate((s) => {
    const el = document.querySelector(s)
    if (!el) throw new Error('missing ' + s)
    el.click()
  }, sel)
}

for (const [name, page] of [['PORT', port], ['ORIG', orig]]) {
  console.log('=====', name, '=====')
  await click(page, '[data-act="deploy"]')
  await new Promise((r) => setTimeout(r, 300))
  console.log('after deploy 0.3s:', JSON.stringify(await state(page), null, 1))
  await new Promise((r) => setTimeout(r, 1000))
  console.log('intro 1.3s:', JSON.stringify(await state(page), null, 1))
  await new Promise((r) => setTimeout(r, 2800))
  console.log('playing:', JSON.stringify(await state(page), null, 1))
  await page.screenshot({ path: `examples/saltline/scripts/${name.toLowerCase()}-playing.png` })
}

await browser.close()
