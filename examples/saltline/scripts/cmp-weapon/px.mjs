import fs from 'node:fs'
import { PNG } from 'pngjs'
const [a, b, ...pts] = process.argv.slice(2)
const A = PNG.sync.read(fs.readFileSync(a)), B = PNG.sync.read(fs.readFileSync(b))
for (const p of pts) {
  const [x, y] = p.split(',').map(Number)
  const i = (y * A.width + x) * 4
  console.log(p, 'orig', [A.data[i], A.data[i+1], A.data[i+2]].join(','), 'port', [B.data[i], B.data[i+1], B.data[i+2]].join(','))
}
