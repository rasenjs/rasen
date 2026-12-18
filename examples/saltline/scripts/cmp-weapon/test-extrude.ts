import { extrudeX } from '../../src/weapon/geo'
const y: [number, number][] = [
  [-0.1, -0.021],
  [0.099, -0.021],
  [0.101, -0.03],
  [0.098, -0.088],
  [0.036, -0.082],
  [0.031, -0.058],
  [-0.03, -0.058],
  [-0.04, -0.066],
  [-0.078, -0.055],
  [-0.1, -0.044],
]
const g = extrudeX(y, -0.019, 0.019, 0.0014, [], [1, 1, 1], 0)
let pos = 0, neg = 0
for (let i = 0; i < g.normals!.length; i += 3) {
  const nx = g.normals![i]
  if (nx > 0.99) { pos++; if (pos <= 3) console.log('+X at x=', g.vertices[i], 'y=', g.vertices[i+1], 'z=', g.vertices[i+2]) }
  if (nx < -0.99) { neg++; if (neg <= 3) console.log('-X at x=', g.vertices[i], 'y=', g.vertices[i+1], 'z=', g.vertices[i+2]) }
}
console.log('pos', pos, 'neg', neg)
