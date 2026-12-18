import fs from 'node:fs'
import { PNG } from 'pngjs'

const [src, out, x0, y0, w, h] = process.argv.slice(2)
const img = PNG.sync.read(fs.readFileSync(src))
const X = +x0, Y = +y0, W = +w, H = +h
const dst = new PNG({ width: W, height: H })
for (let y = 0; y < H; y++) {
  for (let x = 0; x < W; x++) {
    const sx = X + x, sy = Y + y
    const si = (sy * img.width + sx) * 4
    const di = (y * W + x) * 4
    dst.data[di] = img.data[si]
    dst.data[di + 1] = img.data[si + 1]
    dst.data[di + 2] = img.data[si + 2]
    dst.data[di + 3] = img.data[si + 3]
  }
}
fs.writeFileSync(out, PNG.sync.write(dst))
