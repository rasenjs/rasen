import puppeteer from 'puppeteer'
import fs from 'node:fs'
import path from 'node:path'

const poses = ['hip', 'ads', 'sprint', 'fire', 'reload', 'empty', 'side', 'right', 'top', 'hands', 'rhand', 'muzzle', 'optic', 'lower']
const outDir = path.dirname(new URL(import.meta.url).pathname)
const browser = await puppeteer.launch({
  headless: 'new',
  executablePath: '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  args: ['--no-sandbox', '--use-angle=metal', '--enable-unsafe-swiftshader'],
})
const page = await browser.newPage()
await page.setViewport({ width: 1280, height: 720 })
page.on('pageerror', (e) => console.log('[pageerror]', e.message.slice(0, 300)))
for (const [label, base] of [['orig', 'http://localhost:3040'], ['port', 'http://localhost:3019']]) {
  for (const pose of poses) {
    await page.goto(`${base}/?show=weapon&wpose=${pose}`, { waitUntil: 'domcontentloaded', timeout: 60000 })
    await new Promise((r) => setTimeout(r, 2500))
    await page.screenshot({ path: path.join(outDir, `${label}-${pose}.png`) })
    console.log(label, pose)
  }
}
await browser.close()
