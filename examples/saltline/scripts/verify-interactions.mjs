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
await page.goto('http://localhost:3019/?autostart&noaudio', { waitUntil: 'domcontentloaded', timeout: 60000 })
await new Promise((r) => setTimeout(r, 2500))

await page.evaluate(() => {
  window.__step = (dt, n = 1) => {
    const g = window.__G
    for (let i = 0; i < n; i++) {
      g.input.update(dt)
      const active = g.game.update(dt) !== false && g.game.state !== 'title' && g.game.state !== 'paused'
      if (active) {
        g.player.update(dt)
        g.weapon.update(dt)
        g.enemies.update(dt)
      }
      g.hud.update(dt)
      g.input.endFrame()
    }
  }
})

const snap = () =>
  page.evaluate(() => {
    const g = window.__G
    const ui = document.getElementById('ui')
    const q = (s) => ui?.querySelector(s)
    return {
      state: g?.game?.state,
      menu: q('.menu')?.dataset.screen,
      hud: q('.hud')?.className,
      obj: q('.h-obj-t')?.textContent,
      relays: q('.h-relays b')?.textContent,
      pips: [...(q('.h-relays')?.querySelectorAll('i') || [])].map((i) => i.className),
      heading: q('.h-heading')?.textContent,
      promptClass: q('.h-prompt')?.className,
      promptKey: q('.h-key')?.textContent,
      promptKeyClass: q('.h-key')?.className,
      promptLabel: q('.h-plabel')?.textContent,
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
      pipsAmmo: q('.h-pips')?.children.length,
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
      deadTime: q('[data-f="dead-time"]')?.textContent,
      deadRelays: q('[data-f="dead-relays"]')?.textContent,
      deadRelaysLabel: q('.m-dead .m-stats div:nth-child(2) dt')?.textContent,
      debrief: {
        time: q('[data-f="time"]')?.textContent,
        acc: q('[data-f="acc"]')?.textContent,
        kills: q('[data-f="kills"]')?.textContent,
        retries: q('[data-f="retries"]')?.textContent,
        rating: q('[data-f="rating"]')?.textContent,
      },
      player: g?.player
        ? {
            x: +g.player.pos.x.toFixed(2),
            y: +g.player.pos.y.toFixed(2),
            z: +g.player.pos.z.toFixed(2),
            yaw: +g.player.yaw.toFixed(3),
            health: g.player.health,
            alive: g.player.alive,
          }
        : null,
      weapon: g?.weapon
        ? {
            ammo: g.weapon.ammo,
            reserve: g.weapon.reserve,
            state: g.weapon.state,
            name: g.weapon.name,
            magSize: g.weapon.magSize,
          }
        : null,
      run: g?.game?.run
        ? {
            time: +g.game.run.time.toFixed(2),
            cut: g.game.run.cut,
            allCut: g.game.run.allCut,
            relays: g.game.run.relays.map((r) => ({ id: r.id, short: r.short, t: +r.t.toFixed(2), cut: r.cut, cutting: r.cutting })),
            queue: g.game.run.queue.length,
            holdoutWave: g.game.run.holdoutWave,
          }
        : null,
      enemies: g?.enemies?.stats ? g.enemies.stats() : null,
    }
  })

const log = (label, s) => console.log(label, JSON.stringify(s))

await page.evaluate(() => window.__step(0.05, 40))
log('after 2s sim:', await snap())

// Teleport near relay A and face it
await page.evaluate(() => {
  const g = window.__G
  const o = g.level.objectives[0]
  const p = g.player
  p.pos.x = o.pos.x
  p.pos.z = o.pos.z + 1.5
  p.pos.y = o.pos.y
  p.yaw = 0
  p.pitch = 0
  p.vel.x = p.vel.y = p.vel.z = 0
  window.__step(0.05, 2)
})
log('near relay:', await snap())

// Hold E
await page.evaluate(() => {
  window.dispatchEvent(new KeyboardEvent('keydown', { code: 'KeyE', bubbles: true }))
  window.__step(0.05, 10)
})
log('cutting 0.5s:', await snap())

await page.evaluate(() => {
  window.__step(0.05, 50)
  window.dispatchEvent(new KeyboardEvent('keyup', { code: 'KeyE', bubbles: true }))
})
log('after cut:', await snap())

// Pause via Escape
await page.evaluate(() => {
  window.dispatchEvent(new KeyboardEvent('keydown', { code: 'Escape', bubbles: true }))
  window.__step(0.05, 1)
  window.dispatchEvent(new KeyboardEvent('keyup', { code: 'Escape', bubbles: true }))
})
log('paused:', await snap())

// Resume via button
await page.evaluate(() => document.querySelector('[data-act="resume"]')?.click())
await page.evaluate(() => window.__step(0.05, 2))
log('resumed:', await snap())

// Kill player
await page.evaluate(() => {
  const g = window.__G
  g.player.damage(1000, null)
  window.__step(0.05, 40)
})
log('dead:', await snap())

// Retry
await page.evaluate(() => document.querySelector('[data-act="retry"]')?.click())
await page.evaluate(() => window.__step(0.05, 2))
log('retry:', await snap())

await browser.close()
