/**
 * Pixel comparison between a port screenshot and the original.
 *
 *   node examples/saltline/scripts/diff.mjs <original.png> <port.png> [diff.png]
 *
 * Prints the fraction of differing pixels (pixelmatch, threshold 0.1) and the
 * mean absolute channel error, and writes a diff image when a third path is
 * given. Both images must have the same dimensions.
 */
import fs from 'node:fs'
import { PNG } from 'pngjs'
import pixelmatch from 'pixelmatch'

const [a, b, out] = process.argv.slice(2)
if (!a || !b) {
  console.error('usage: diff.mjs <original.png> <port.png> [diff.png]')
  process.exit(1)
}
const imgA = PNG.sync.read(fs.readFileSync(a))
const imgB = PNG.sync.read(fs.readFileSync(b))
if (imgA.width !== imgB.width || imgA.height !== imgB.height) {
  console.error(`size mismatch: ${imgA.width}x${imgA.height} vs ${imgB.width}x${imgB.height}`)
  process.exit(2)
}
const { width, height } = imgA
const diff = new PNG({ width, height })
const mismatched = pixelmatch(imgA.data, imgB.data, diff.data, width, height, { threshold: 0.1 })
let sum = 0
for (let i = 0; i < imgA.data.length; i += 4) {
  sum += Math.abs(imgA.data[i] - imgB.data[i]) + Math.abs(imgA.data[i + 1] - imgB.data[i + 1]) + Math.abs(imgA.data[i + 2] - imgB.data[i + 2])
}
const meanAbs = sum / ((imgA.data.length / 4) * 3)
console.log(JSON.stringify({ width, height, mismatched, mismatchPct: +((mismatched / (width * height)) * 100).toFixed(2), meanAbsError: +meanAbs.toFixed(2) }))
if (out) fs.writeFileSync(out, PNG.sync.write(diff))
