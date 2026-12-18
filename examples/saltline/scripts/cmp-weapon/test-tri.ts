import { triangulateShape } from '../../src/weapon/geo'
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
const tris = triangulateShape(y.map(([x, yy]) => ({ x, y: yy })), [])
for (let i = 0; i < 6; i += 3) {
  const a = y[tris[i]], b = y[tris[i+1]], c = y[tris[i+2]]
  const cross = (b[0]-a[0])*(c[1]-a[1]) - (b[1]-a[1])*(c[0]-a[0])
  console.log(tris[i], tris[i+1], tris[i+2], 'cross', cross)
}
