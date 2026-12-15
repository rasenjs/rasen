/**
 * Model loading + geometry assembly for 花开富贵.
 *
 * Loads the GLB models with `loadGLBModel` (per-primitive meshes with vertex
 * colours, materials and skinning data) and builds the merged geometries the
 * scene renders: flagstones, seal/target marks, the pot (vessel + bud/peony
 * bloom morph) and the yard.
 */

import { loadGLBModel, type GLBModel, type GLBPrimitive } from '@rasenjs/assets'
import { mergeGeos, type Geo } from './geo'

export interface Models {
  flagstones: Geo[]
  seal: Geo
  target: Geo
  bud: Geo
  ivory: Geo
  peony: Geo
  terracotta: Geo
  yard: GLBModel
  gardener: GLBModel
}

function primToGeo(p: GLBPrimitive): Geo {
  return {
    vertices: p.vertices,
    normals: p.normals,
    colors: p.vertexColors,
    indices: p.indices,
  }
}

function modelGeo(m: GLBModel): Geo {
  return mergeGeos(m.primitives.map(primToGeo))
}

const BASE = '/assets/models/'

export async function loadModels(onProgress?: (loaded: number, total: number) => void): Promise<Models> {
  const names = [
    'flagstone1', 'flagstone2', 'flagstone3', 'flagstone4', 'flagstone5', 'flagstone6',
    'seal', 'target', 'bud', 'ivory', 'peony', 'terracotta', 'yard', 'gardener',
  ]
  let loaded = 0
  const load = async (name: string): Promise<GLBModel> => {
    const m = await loadGLBModel(`${BASE}${name}.glb`)
    onProgress?.(++loaded, names.length)
    return m
  }
  const [f1, f2, f3, f4, f5, f6, seal, target, bud, ivory, peony, terracotta, yard, gardener] =
    await Promise.all(names.map(load))

  return {
    flagstones: [f1, f2, f3, f4, f5, f6].map(modelGeo),
    seal: modelGeo(seal),
    target: modelGeo(target),
    bud: modelGeo(bud),
    ivory: modelGeo(ivory),
    peony: modelGeo(peony),
    terracotta: modelGeo(terracotta),
    yard,
    gardener,
  }
}

// --- peony bloom morph ------------------------------------------------------

const TAU = Math.PI * 2
const MORPH_STEPS = 12
const PETAL_COUNTS = [9, 8, 8, 7, 6]
const PETAL_VERTS = 63
const VA = 0.679
const MC = 0.29
const AU = Math.sin(MC)
const OU = Math.cos(MC)

const clamp01 = (v: number): number => Math.min(1, Math.max(0, v))
const smooth = (v: number, a: number, b: number): number => {
  const t = clamp01((v - a) / (b - a))
  return t * t * (3 - 2 * t)
}
const lerp = (a: number, b: number, t: number): number => a + (b - a) * t

/**
 * Blend the bud (1232 verts) + peony (938 + 3128 verts) into one bloom frame.
 * Port of the original `A0` morph builder.
 */
function bloomFrame(
  bud: Float32Array,
  peonyA: Float32Array,
  peonyB: Float32Array,
  n: number
): Float32Array {
  const budCount = bud.length / 3
  const aCount = peonyA.length / 3
  const bCount = peonyB.length / 3
  const out = new Float32Array((budCount + aCount + bCount) * 3)
  const r = smooth(n, 0, 0.72)
  const a = lerp(0.487, VA, r)
  const o = smooth(n, 0.02, 0.43)
  const c = r * MC
  const l = Math.sin(c)
  const h = Math.cos(c)

  for (let b = 0; b < budCount; b++) {
    const m = bud[b * 3], d = bud[b * 3 + 1], x = bud[b * 3 + 2]
    if (b < 490) {
      out[b * 3] = 0; out[b * 3 + 1] = 0.39; out[b * 3 + 2] = 0
    } else if (b < 872) {
      const v = b >= 620
      const g = smooth(n, 0.025, v ? 0.32 : 0.42)
      out[b * 3] = m * (1 - g)
      out[b * 3 + 1] = lerp(d, 0.47, g) + 0.075 * r
      out[b * 3 + 2] = x * (1 - g)
    } else {
      const v = Math.floor((b - 872) / 40) * (TAU / 9) + 0.14
      const g = clamp01((d - 0.414) / 0.32)
      const M = smooth(n, 0.4, 0.76)
      const w = Math.cos(v), T = -Math.sin(v)
      const R = 0.015 + 0.196 * g - (w * m + T * x)
      const y = a - 0.06 + 0.08 * Math.sin(g * Math.PI) + 0.014 * g
      out[b * 3] = (m + w * R * o) * (1 - M)
      out[b * 3 + 1] = lerp(lerp(d, y, o), a, M)
      out[b * 3 + 2] = (x + T * R * o) * (1 - M)
    }
  }

  const u = smooth(n, 0.08, 0.68)
  for (let b = 0; b < aCount; b++) {
    const m = peonyA[b * 3], d = peonyA[b * 3 + 1], x = peonyA[b * 3 + 2]
    const v = b + budCount
    if (b < 315 || (b >= 525 && b < 700)) {
      const g = b < 315 ? b : b - 210
      out[v * 3] = lerp(bud[g * 3], m, r)
      out[v * 3 + 1] = lerp(bud[g * 3 + 1], d, r)
      out[v * 3 + 2] = lerp(bud[g * 3 + 2], x, r)
    } else if (b < 910) {
      out[v * 3] = m * u
      out[v * 3 + 1] = lerp(0.42, d, u)
      out[v * 3 + 2] = x * u
    } else {
      out[v * 3] = m
      out[v * 3 + 1] = 0.36 + (d - 0.36) * (0.44 + 0.56 * r)
      out[v * 3 + 2] = x
    }
  }

  let f = 0
  const p = budCount + aCount
  for (let layer = 0; layer < PETAL_COUNTS.length; layer++) {
    const count = PETAL_COUNTS[layer]
    for (let d = 0; d < count; d++) {
      const x = (d * TAU) / count + layer * 0.39
      const v = Math.cos(x), g = Math.sin(x)
      const M = 0.07 + 0.09 * layer + 0.018 * Math.sin(3.7 * d)
      for (let w = 0; w < PETAL_VERTS; w++, f++) {
        const T = Math.floor(w / 9) / 6
        const R = ((w % 9) - 4) / 4
        const y = smooth(n, M + 0.07 * T, M + 0.472 + 0.071 * T)
        const S = peonyB[f * 3], P = peonyB[f * 3 + 1] - VA, I = peonyB[f * 3 + 2]
        const z = P * AU - I * OU
        const H = P * OU + I * AU
        const B = Math.sin(Math.PI * T)
        const G = (0.028 + 0.071 * B) * (1 - 0.152 * layer)
        const Z = R * (0.007 + 0.034 * B) * (1 - 0.135 * layer)
        const $ = lerp(G * v - Z * g, S, y)
        const ae = lerp(G * g + Z * v, z, y)
        const fe = lerp(0.024 + 0.186 * T - 0.013 * R * R, H, y) + Math.sin(Math.PI * y) * (0.065 - 0.009 * layer) * T
        out[(f + p) * 3] = $
        out[(f + p) * 3 + 1] = a + fe * h + ae * l
        out[(f + p) * 3 + 2] = fe * l - ae * h
      }
    }
  }
  const tail = smooth(n, 0.36, 0.95)
  for (; f < bCount; f++) {
    out[(f + p) * 3] = peonyB[f * 3] * tail
    out[(f + p) * 3 + 1] = a + lerp(0.053, peonyB[f * 3 + 1] - VA, tail)
    out[(f + p) * 3 + 2] = peonyB[f * 3 + 2] * tail
  }
  return out
}

export interface BloomMorph {
  /** Vertex count of the merged bud + peony geometry. */
  count: number
  /** Positions per morph step (MORPH_STEPS + 1 frames). */
  steps: Float32Array[]
  /** Normals per morph step. */
  normals: Float32Array[]
  /** Indices of the merged geometry. */
  indices: Uint32Array
  /** Vertex colours of the merged geometry. */
  colors: Float32Array
}

/** Build the 13-step bloom morph from the bud + peony geometries. */
export function buildBloomMorph(bud: Geo, peony: Geo): BloomMorph {
  const budPos = bud.vertices
  const peonyPos = peony.vertices
  const budCount = budPos.length / 3
  const aCount = 938
  const bCount = peonyPos.length / 3 - aCount
  const peonyA = peonyPos.subarray(0, aCount * 3)
  const peonyB = peonyPos.subarray(aCount * 3)
  const steps: Float32Array[] = []
  const normals: Float32Array[] = []
  for (let i = 0; i <= MORPH_STEPS; i++) {
    const pos = bloomFrame(budPos, peonyA, peonyB, i / MORPH_STEPS)
    steps.push(pos)
    normals.push(computeNormalsFrom(pos, peony.indices!))
  }
  // Vertex colours: bud colours for the bud range, peony colours for the rest.
  const colors = new Float32Array((budCount + aCount + bCount) * 3)
  if (bud.colors) colors.set(bud.colors, 0)
  if (peony.colors) colors.set(peony.colors, budCount * 3)
  return {
    count: budCount + aCount + bCount,
    steps,
    normals,
    indices: peony.indices!,
    colors,
  }
}

function computeNormalsFrom(vertices: Float32Array, indices: Uint32Array): Float32Array {
  const normals = new Float32Array(vertices.length)
  for (let i = 0; i < indices.length; i += 3) {
    const a = indices[i] * 3, b = indices[i + 1] * 3, c = indices[i + 2] * 3
    const e1x = vertices[b] - vertices[a], e1y = vertices[b + 1] - vertices[a + 1], e1z = vertices[b + 2] - vertices[a + 2]
    const e2x = vertices[c] - vertices[a], e2y = vertices[c + 1] - vertices[a + 1], e2z = vertices[c + 2] - vertices[a + 2]
    const nx = e1y * e2z - e1z * e2y
    const ny = e1z * e2x - e1x * e2z
    const nz = e1x * e2y - e1y * e2x
    normals[a] += nx; normals[a + 1] += ny; normals[a + 2] += nz
    normals[b] += nx; normals[b + 1] += ny; normals[b + 2] += nz
    normals[c] += nx; normals[c + 1] += ny; normals[c + 2] += nz
  }
  for (let i = 0; i < normals.length; i += 3) {
    const len = Math.hypot(normals[i], normals[i + 1], normals[i + 2]) || 1
    normals[i] /= len
    normals[i + 1] /= len
    normals[i + 2] /= len
  }
  return normals
}
