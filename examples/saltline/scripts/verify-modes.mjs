import puppeteer from 'puppeteer'

const browser = await puppeteer.launch({
  headless: 'new',
  executablePath: '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  args: ['--no-sandbox', '--use-angle=metal', '--enable-unsafe-swiftshader'],
})

async function open(url) {
  const page = await browser.newPage()
  await page.setViewport({ width: 1280, height: 720 })
  page.on('pageerror', (e) => console.log('[pageerror]', url, e.message.slice(0, 400)))
  page.on('console', (m) => {
    if (m.type() === 'error') console.log('[console]', url, m.text().slice(0, 300))
  })
  await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 60000 })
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
  return page
}

const snap = (page) =>
  page.evaluate(() => {
    const g = window.__G
    const ui = document.getElementById('ui')
    const q = (s) => ui?.querySelector(s)
    return {
      state: g?.game?.state,
      menu: q('.menu')?.dataset.screen,
      hud: q('.hud')?.className,
      locCard: q('.loc-card')?.className,
      obj: q('.h-obj-t')?.textContent,
      relays: q('.h-relays b')?.textContent,
      commsClass: q('.comms')?.className,
      commsText: q('.comms-t')?.textContent,
      promptClass: q('.h-prompt')?.className,
      promptKey: q('.h-key')?.textContent,
      promptKeyClass: q('.h-key')?.className,
      promptLabel: q('.h-plabel')?.textContent,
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
      mode: g?.menus?.mode?.value,
      difficulty: g?.menus?.difficulty?.value,
      damageScale: g?.player?.damageScale,
      run: g?.game?.run
        ? {
            time: +g.game.run.time.toFixed(2),
            cut: g.game.run.cut,
            allCut: g.game.run.allCut,
            holdoutWave: g.game.run.holdoutWave,
            holdoutNext: +g.game.run.holdoutNext.toFixed(2),
            queue: g.game.run.queue.length,
          }
        : null,
      enemies: g?.enemies?.stats ? g.enemies.stats() : null,
      enemyHp: g?.enemies?.list?.map((e) => ({ type: e.type, hp: e.hp, alive: e.alive })),
      touch: g?.input?.touch,
      touchActive: g?.input?.touchActive?.value,
      touchClass: q('.touch')?.className,
      htmlClass: document.documentElement.className,
      adsToggle: g?.input?.adsToggle?.value,
      adsBtnClass: q('.t-ads')?.className,
      interactBtnClass: q('.t-interact')?.className,
      player: g?.player ? { x: +g.player.pos.x.toFixed(2), z: +g.player.pos.z.toFixed(2), health: g.player.health, alive: g.player.alive } : null,
    }
  })

const log = (label, s) => console.log(label, JSON.stringify(s))

// --- Intro flow ---
{
  const page = await open('http://localhost:3019/?noaudio')
  await page.evaluate(() => document.querySelector('[data-act="deploy"]').click())
  await page.evaluate(() => window.__step(0.05, 11))
  log('intro 0.55s:', await snap(page))
  await page.evaluate(() => window.__step(0.05, 16))
  log('intro 1.35s:', await snap(page))
  await page.evaluate(() => window.__step(0.05, 31))
  log('intro 2.9s:', await snap(page))
  await page.evaluate(() => window.__step(0.05, 13))
  log('intro 3.55s:', await snap(page))
  await page.close()
}

// --- Win flow ---
{
  const page = await open('http://localhost:3019/?autostart&noaudio')
  await page.evaluate(() => {
    const g = window.__G
    g.game.debugCut()
    g.game.debugCut()
    g.game.debugCut()
    window.__step(0.05, 2)
  })
  log('all cut:', await snap(page))
  await page.evaluate(() => {
    const g = window.__G
    const ex = g.level.extraction
    g.player.pos.x = ex.pos.x
    g.player.pos.z = ex.pos.z
    g.player.pos.y = ex.pos.y
    window.__step(0.05, 2)
  })
  log('at extraction:', await snap(page))
  await page.evaluate(() => window.__step(0.05, 70))
  log('complete screen:', await snap(page))
  await page.close()
}

// --- Holdout flow ---
{
  const page = await open('http://localhost:3019/?noaudio')
  await page.evaluate(() => {
    document.querySelector('[data-mode="holdout"]').click()
    document.querySelector('[data-diff="hard"]').click()
  })
  log('title holdout/hard:', await snap(page))
  await page.evaluate(() => document.querySelector('[data-act="deploy"]').click())
  await page.evaluate(() => window.__step(0.05, 72))
  log('holdout playing:', await snap(page))
  await page.evaluate(() => window.__step(0.05, 35))
  log('holdout wave 1:', await snap(page))
  await page.evaluate(() => {
    const g = window.__G
    g.player.damage(1000, null)
    window.__step(0.05, 40)
  })
  log('holdout dead:', await snap(page))
  await page.close()
}

// --- Touch flow ---
{
  const page = await open('http://localhost:3019/?autostart&noaudio')
  await page.evaluate(() => {
    window.dispatchEvent(new Event('touchstart'))
    window.__step(0.05, 2)
  })
  log('touch enabled:', await snap(page))
  await page.evaluate(() => {
    const g = window.__G
    const o = g.level.objectives[0]
    const p = g.player
    p.pos.x = o.pos.x
    p.pos.z = o.pos.z + 1.5
    p.pos.y = o.pos.y
    p.yaw = 0
    p.pitch = 0
    window.__step(0.05, 2)
  })
  log('touch near relay:', await snap(page))
  await page.evaluate(() => {
    const g = window.__G
    g.input.touchButton('ads', true)
    window.__step(0.05, 2)
  })
  log('touch ads on:', await snap(page))
  await page.close()
}

await browser.close()
