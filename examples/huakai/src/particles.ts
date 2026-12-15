/**
 * Bloom particles — petals and sparks.
 *
 * Port of the original `P0` system: up to 4 bursts, each spawning 10 petals
 * and 17 sparks that drift outward and fade over 1.26s. The active particles
 * are baked into two dynamic geometries (one per kind) each frame.
 */

import type { Geo } from './geo'

const TAU = Math.PI * 2
const MAX_BURSTS = 4
const PETALS = 10
const SPARKS = 17
const LIFE = 1.26

const clamp01 = (v: number): number => Math.min(1, Math.max(0, v))
const smooth = (v: number, a: number, b: number): number => {
  const t = clamp01((v - a) / (b - a))
  return t * t * (3 - 2 * t)
}

interface BaseGeo {
  positions: Float32Array
  colors: Float32Array
  indices: Uint16Array
}

function petalBase(): BaseGeo {
  const positions: number[] = []
  const colors: number[] = []
  const indices: number[] = []
  const c0 = [0xf4 / 255, 0x1a / 255, 0x70 / 255]
  const c1 = [0xff / 255, 0xa8 / 255, 0xcb / 255]
  for (let a = 0; a <= 5; a++) {
    const o = a / 5
    for (let c = 0; c <= 4; c++) {
      const l = (c - 2) / 2
      const h = 0.34 * Math.sin(o * Math.PI * 0.83) + 0.015
      positions.push(h * l, o - 0.46 - 0.1 * l * l * o * o, 0.23 * o * o + 0.125 * l * l * Math.sin(o * 3))
      const t = 0.75 * o + 0.2 * l * l
      colors.push(c0[0] + (c1[0] - c0[0]) * t, c0[1] + (c1[1] - c0[1]) * t, c0[2] + (c1[2] - c0[2]) * t)
      const u = a * 5 + c
      if (a && c) indices.push(u - 6, u - 5, u - 1, u - 1, u - 5, u)
    }
  }
  return {
    positions: new Float32Array(positions),
    colors: new Float32Array(colors),
    indices: new Uint16Array(indices),
  }
}

function sparkBase(): BaseGeo {
  const positions: number[] = [0, 0, 0]
  const colors: number[] = [1.7, 1.45, 0.88]
  const indices: number[] = []
  for (let i = 0; i < 8; i++) {
    const r = (Math.PI * i) / 4
    const a = i % 2 ? 0.21 : 0.78
    positions.push(0.77 * a * Math.cos(r), a * Math.sin(r), 0)
    colors.push(1.4, 0.49, 0.025)
    indices.push(0, i + 1, ((i + 1) % 8) + 1)
  }
  return {
    positions: new Float32Array(positions),
    colors: new Float32Array(colors),
    indices: new Uint16Array(indices),
  }
}

interface Burst {
  x: number
  y: number
  z: number
  turn: number
  age: number
}

export interface Particles {
  petalGeo: Geo
  sparkGeo: Geo
  burst(x: number, y: number, z: number): void
  update(dt: number): void
  clear(): void
}

export function createParticles(): Particles {
  const petal = petalBase()
  const spark = sparkBase()
  const bursts: Burst[] = []

  const petalGeo: Geo = {
    vertices: new Float32Array(PETALS * MAX_BURSTS * 30 * 3),
    normals: new Float32Array(PETALS * MAX_BURSTS * 30 * 3),
    colors: new Float32Array(PETALS * MAX_BURSTS * 30 * 3),
    indices: new Uint32Array(PETALS * MAX_BURSTS * 24),
  }
  const sparkGeo: Geo = {
    vertices: new Float32Array(SPARKS * MAX_BURSTS * 9 * 3),
    normals: new Float32Array(SPARKS * MAX_BURSTS * 9 * 3),
    colors: new Float32Array(SPARKS * MAX_BURSTS * 9 * 3),
    indices: new Uint32Array(SPARKS * MAX_BURSTS * 8 * 3),
  }

  const append = (
    out: Geo,
    base: BaseGeo,
    vOff: number,
    iOff: number,
    x: number, y: number, z: number,
    rx: number, ry: number, rz: number,
    scale: number
  ): { vOff: number; iOff: number } => {
    // Rotation matrix from Euler XYZ.
    const cx = Math.cos(rx), sx = Math.sin(rx)
    const cy = Math.cos(ry), sy = Math.sin(ry)
    const cz = Math.cos(rz), sz = Math.sin(rz)
    const m00 = cy * cz, m01 = -cy * sz, m02 = sy
    const m10 = sx * sy * cz + cx * sz, m11 = -sx * sy * sz + cx * cz, m12 = -sx * cy
    const m20 = -cx * sy * cz + sx * sz, m21 = cx * sy * sz + sx * cz, m22 = cx * cy
    const vc = base.positions.length / 3
    for (let i = 0; i < vc; i++) {
      const px = base.positions[i * 3] * scale
      const py = base.positions[i * 3 + 1] * scale
      const pz = base.positions[i * 3 + 2] * scale
      const o = (vOff + i) * 3
      out.vertices[o] = m00 * px + m01 * py + m02 * pz + x
      out.vertices[o + 1] = m10 * px + m11 * py + m12 * pz + y
      out.vertices[o + 2] = m20 * px + m21 * py + m22 * pz + z
      out.normals![o] = m02
      out.normals![o + 1] = m12
      out.normals![o + 2] = m22
      out.colors![o] = base.colors[i * 3]
      out.colors![o + 1] = base.colors[i * 3 + 1]
      out.colors![o + 2] = base.colors[i * 3 + 2]
    }
    for (let i = 0; i < base.indices.length; i++) {
      out.indices![iOff + i] = base.indices[i] + vOff
    }
    return { vOff: vOff + vc, iOff: iOff + base.indices.length }
  }

  const update = (dt: number): void => {
    let pv = 0, pi = 0, sv = 0, si = 0
    for (let b = bursts.length - 1; b >= 0; b--) {
      const m = bursts[b]
      m.age += dt
      if (m.age >= LIFE) {
        bursts.splice(b, 1)
        continue
      }
      for (let d = 0; d < PETALS + SPARKS; d++) {
        const isSpark = d >= PETALS
        const v = m.turn + 2.4 * d
        const g = m.age - 0.015 * (d % 7)
        const M = g / (isSpark ? 0.49 + 0.07 * (d % 5) : 0.93 + 0.06 * (d % 5))
        if (M <= 0 || M >= 1) continue
        const w = smooth(M, 0, 0.16) * (1 - smooth(M, 0.52, 1))
        const T = isSpark ? 0.44 * M : (1.53 + 0.12 * (d % 4)) * g - 2.33 * g * g
        const R = 0.09 + (0.32 + 0.048 * (d % 6)) * (1 - (1 - M) ** 3)
        const y = v + 0.42 * M + (isSpark ? 0 : 0.09 * Math.sin(11 * M + v))
        const px = m.x + R * Math.cos(y)
        const py = m.y + T
        const pz = m.z + R * Math.sin(y)
        if (py < 0.04) continue
        if (isSpark) {
          const r = append(
            sparkGeo, spark, sv, si,
            px, py, pz,
            -0.83, 0, 0.24 * Math.sin(v + M * 8),
            w * (0.061 + 0.021 * (d % 3))
          )
          sv = r.vOff; si = r.iOff
        } else {
          const r = append(
            petalGeo, petal, pv, pi,
            px, py, pz,
            v + g * 4, g * 6 + d, 1.7 * Math.cos(v + g * 4),
            w * (0.119 + 0.018 * (d % 4))
          )
          pv = r.vOff; pi = r.iOff
        }
      }
    }
    petalGeo.indices = petalGeo.indices!.subarray(0, pi)
    sparkGeo.indices = sparkGeo.indices!.subarray(0, si)
    petalGeo.vertices = petalGeo.vertices.subarray(0, pv * 3)
    petalGeo.normals = petalGeo.normals!.subarray(0, pv * 3)
    petalGeo.colors = petalGeo.colors!.subarray(0, pv * 3)
    sparkGeo.vertices = sparkGeo.vertices.subarray(0, sv * 3)
    sparkGeo.normals = sparkGeo.normals!.subarray(0, sv * 3)
    sparkGeo.colors = sparkGeo.colors!.subarray(0, sv * 3)
  }

  return {
    petalGeo,
    sparkGeo,
    burst(x: number, y: number, z: number) {
      if (bursts.length >= MAX_BURSTS) bursts.shift()
      bursts.push({ x, y, z, turn: Math.random() * TAU, age: 0 })
    },
    update,
    clear() {
      bursts.length = 0
      update(0)
    },
  }
}
