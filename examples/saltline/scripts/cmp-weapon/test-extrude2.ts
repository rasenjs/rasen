import { extrudeGeometry } from '../../src/weapon/geo'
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
const g = extrudeGeometry(y, [], 0.0352, 0.0014, [1, 1, 1], 0)
// print first 6 triangles (2 caps * 3 tris?) with z and normal
for (let t = 0; t < 12; t++) {
  const i = t * 9
  const z = g.vertices[i + 2]
  const nz = g.normals![i + 2]
  console.log('tri', t, 'z', z.toFixed(4), 'nz', nz.toFixed(3), 'v', Array.from(g.vertices.slice(i, i + 9)).map(x => +x.toFixed(3)).join(','))
}
