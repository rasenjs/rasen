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
      hitClass: q('.h-hit')?.className,
      hitAnims: q('.h-hit')?.getAnimations?.().length,
      feed: [...(q('.h-feed')?.querySelectorAll('.h-fl') || [])].map((f) => ({ cls: f.className, html: f.innerHTML })),
      warnClass: q('.h-warn')?.className,
      warnText: q('.h-warn')?.textContent,
      msgClass: q('.h-msg')?.className,
      msgText: q('.h-msg')?.textContent,
      commsClass: q('.comms')?.className,
      commsText: q('.comms-t')?.textContent,
      arcs: [...(q('.h-arcs')?.querySelectorAll('.h-arc') || [])].map((a) => ({ op: a.style.opacity, tr: a.style.transform, svg: !!a.querySelector('svg') })),
      objClass: q('.h-obj')?.className,
      objText: q('.h-obj-t')?.textContent,
      relaysClass: q('.h-relays')?.className,
      relaysText: q('.h-relays b')?.textContent,
      pips: [...(q('.h-relays')?.querySelectorAll('i') || [])].map((i) => i.className),
      ammoClass: q('.h-ammo')?.className,
      ammo: q('.h-ammo-n')?.textContent,
      reserve: q('.h-ammo-r')?.textContent,
      cue: q('.h-cue')?.textContent,
      cueClass: q('.h-cue')?.className,
      pipsAmmo: [...(q('.h-pips')?.querySelectorAll('i') || [])].map((i) => i.className).join(','),
      hp: q('.h-hp-n')?.textContent,
      hpClass: q('.h-health')?.className,
      hpSegs: [...(q('.h-hp-bar')?.querySelectorAll('i') || [])].map((i) => i.className).join(','),
      crossClass: q('.h-cross')?.className,
      crossT: q('.h-cross .c-t')?.style.transform,
      marksClass: q('.h-marks')?.className,
      promptClass: q('.h-prompt')?.className,
      promptKey: q('.h-key')?.textContent,
      promptKeyClass: q('.h-key')?.className,
      promptLabel: q('.h-plabel')?.textContent,
      promptDash: q('.h-prompt .fg')?.getAttribute('stroke-dashoffset'),
    }
  })

const log = (label, s) => console.log(label, JSON.stringify(s))

// Hit marker + feed + weak point
await page.evaluate(() => {
  const g = window.__G
  g.events.emit('enemy:killed', { type: 'gull' })
  g.events.emit('player:hitEnemy', { killed: true, weak: true })
  window.__step(0.05, 1)
})
log('kill+weak:', await snap())

// Damage arc
await page.evaluate(() => {
  const g = window.__G
  g.events.emit('player:hit', { amount: 10, fromPos: { x: g.player.pos.x + 5, y: 1, z: g.player.pos.z } })
  window.__step(0.05, 1)
})
log('damage arc:', await snap())

// Warn + message + radio
await page.evaluate(() => {
  const g = window.__G
  g.hud.warn('Contact — NORTH', 3.4)
  g.hud.message('Relays still live', 3)
  g.hud.radio('Test radio line', 2)
  window.__step(0.05, 1)
})
log('warn/msg/radio:', await snap())

// Low ammo / empty / reload cues
await page.evaluate(() => {
  const g = window.__G
  g.weapon.ammo = 5
  window.__step(0.05, 1)
})
log('low ammo:', await snap())
await page.evaluate(() => {
  const g = window.__G
  g.weapon.ammo = 0
  g.weapon.reserve = 0
  window.__step(0.05, 1)
})
log('empty:', await snap())
await page.evaluate(() => {
  const g = window.__G
  g.weapon.ammo = 0
  g.weapon.reserve = 10
  window.__step(0.05, 1)
})
log('empty with reserve:', await snap())
await page.evaluate(() => {
  const g = window.__G
  g.weapon.state = 'reloading'
  window.__step(0.05, 1)
})
log('reloading:', await snap())
await page.evaluate(() => {
  const g = window.__G
  g.weapon.state = 'idle'
  g.weapon.ammo = 30
  g.weapon.reserve = 150
  window.__step(0.05, 1)
})
log('restored:', await snap())

// Health states
await page.evaluate(() => {
  const g = window.__G
  g.player.health = 25
  window.__step(0.05, 1)
})
log('low hp:', await snap())
await page.evaluate(() => {
  const g = window.__G
  g.player.health = 100
  window.__step(0.05, 1)
})
log('full hp:', await snap())

// Relays all cut
await page.evaluate(() => {
  const g = window.__G
  g.hud.setRelays(3, 3)
  window.__step(0.05, 1)
})
log('relays all:', await snap())

// Prompt with touch key
await page.evaluate(() => {
  const g = window.__G
  window.dispatchEvent(new Event('touchstart'))
  g.hud.setPrompt('Cut relay A', 0.5)
  window.__step(0.05, 1)
})
log('touch prompt:', await snap())

// Prompt with gamepad key (simulate gamepad flag)
await page.evaluate(() => {
  const g = window.__G
  g.input.touch = false
  g.input.gamepad = true
  g.input.locked = false
  g.hud.setPrompt('Cut relay B', 0.25)
  window.__step(0.05, 1)
})
log('gamepad prompt:', await snap())

await browser.close()
