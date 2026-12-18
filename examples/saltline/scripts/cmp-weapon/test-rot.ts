import { createGeo, rotateYGeo } from '../../src/weapon/geo'
const g = createGeo(new Float32Array([0, 0, 1]), new Float32Array([0, 0, 1]))
rotateYGeo(g, Math.PI / 2)
console.log('v', Array.from(g.vertices).map(x => +x.toFixed(3)), 'n', Array.from(g.normals!).map(x => +x.toFixed(3)))
