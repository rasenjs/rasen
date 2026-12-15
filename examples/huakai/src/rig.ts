/**
 * Gardener rig — procedural pose + CPU skinning.
 *
 * Port of the original `E0` rig: a 20-joint skeleton driven by a small set of
 * pose parameters (walk cycle, carry, bend, reach, cheer) with two 3-bone IK
 * chains (arms and legs). The GLB's skinned meshes are re-skinned on the CPU
 * into the vertex buffers the `<mesh>` components read.
 */

import type { GLBModel } from '@rasenjs/assets'
import type { Geo } from './geo'

type V3 = [number, number, number]
type Q4 = [number, number, number, number]

const clamp = (v: number, a: number, b: number): number => Math.min(b, Math.max(a, v))
const lerp = (a: number, b: number, t: number): number => a + (b - a) * t
const smoothstep = (v: number, a: number, b: number): number => {
  const t = clamp((v - a) / (b - a), 0, 1)
  return t * t * (3 - 2 * t)
}

// --- quaternion helpers -----------------------------------------------------

function qMul(a: Q4, b: Q4): Q4 {
  const [ax, ay, az, aw] = a
  const [bx, by, bz, bw] = b
  return [
    ax * bw + aw * bx + ay * bz - az * by,
    ay * bw + aw * by + az * bx - ax * bz,
    az * bw + aw * bz + ax * by - ay * bx,
    aw * bw - ax * bx - ay * by - az * bz,
  ]
}

function qInv(q: Q4): Q4 {
  const [x, y, z, w] = q
  const lenSq = x * x + y * y + z * z + w * w
  if (lenSq === 0) return [0, 0, 0, 1]
  const s = 1 / lenSq
  return [-x * s, -y * s, -z * s, w * s]
}

function qFromEuler(x: number, y: number, z: number): Q4 {
  const c1 = Math.cos(x / 2), c2 = Math.cos(y / 2), c3 = Math.cos(z / 2)
  const s1 = Math.sin(x / 2), s2 = Math.sin(y / 2), s3 = Math.sin(z / 2)
  return [
    s1 * c2 * c3 + c1 * s2 * s3,
    c1 * s2 * c3 - s1 * c2 * s3,
    c1 * c2 * s3 + s1 * s2 * c3,
    c1 * c2 * c3 - s1 * s2 * s3,
  ]
}

function qFromAxisAngle(ax: number, ay: number, az: number, angle: number): Q4 {
  const half = angle / 2
  const s = Math.sin(half)
  return [ax * s, ay * s, az * s, Math.cos(half)]
}

function qFromUnitVectors(a: V3, b: V3): Q4 {
  const r = a[0] * b[0] + a[1] * b[1] + a[2] * b[2] + 1
  if (r < 1e-6) {
    if (Math.abs(a[0]) > Math.abs(a[2])) return normalizeQ([-a[1], a[0], 0, r])
    return normalizeQ([0, -a[2], a[1], r])
  }
  return normalizeQ([
    a[1] * b[2] - a[2] * b[1],
    a[2] * b[0] - a[0] * b[2],
    a[0] * b[1] - a[1] * b[0],
    r,
  ])
}

function normalizeQ(q: Q4): Q4 {
  const len = Math.hypot(q[0], q[1], q[2], q[3]) || 1
  return [q[0] / len, q[1] / len, q[2] / len, q[3] / len]
}

function qSlerp(a: Q4, b: Q4, t: number): Q4 {
  let dot = a[0] * b[0] + a[1] * b[1] + a[2] * b[2] + a[3] * b[3]
  let bb = b
  if (dot < 0) {
    dot = -dot
    bb = [-b[0], -b[1], -b[2], -b[3]]
  }
  if (dot > 0.9995) {
    return normalizeQ([
      a[0] + (bb[0] - a[0]) * t,
      a[1] + (bb[1] - a[1]) * t,
      a[2] + (bb[2] - a[2]) * t,
      a[3] + (bb[3] - a[3]) * t,
    ])
  }
  const theta0 = Math.acos(dot)
  const theta = theta0 * t
  const sinTheta = Math.sin(theta)
  const sinTheta0 = Math.sin(theta0)
  const s0 = Math.cos(theta) - (dot * sinTheta) / sinTheta0
  const s1 = sinTheta / sinTheta0
  return [
    s0 * a[0] + s1 * bb[0],
    s0 * a[1] + s1 * bb[1],
    s0 * a[2] + s1 * bb[2],
    s0 * a[3] + s1 * bb[3],
  ]
}

function qRotate(q: Q4, v: V3): V3 {
  const [x, y, z, w] = q
  const ix = w * v[0] + y * v[2] - z * v[1]
  const iy = w * v[1] + z * v[0] - x * v[2]
  const iz = w * v[2] + x * v[1] - y * v[0]
  const iw = -x * v[0] - y * v[1] - z * v[2]
  return [
    ix * w + iw * -x + iy * -z - iz * -y,
    iy * w + iw * -y + iz * -x - ix * -z,
    iz * w + iw * -z + ix * -y - iy * -x,
  ]
}

// --- matrix helpers (column-major, 16 floats) -------------------------------

type M4 = Float32Array

function m4Identity(): M4 {
  return new Float32Array([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1])
}

function m4Compose(p: V3, q: Q4, s: V3): M4 {
  const [x, y, z, w] = q
  const x2 = x + x, y2 = y + y, z2 = z + z
  const xx = x * x2, xy = x * y2, xz = x * z2
  const yy = y * y2, yz = y * z2, zz = z * z2
  const wx = w * x2, wy = w * y2, wz = w * z2
  return new Float32Array([
    (1 - (yy + zz)) * s[0], (xy + wz) * s[0], (xz - wy) * s[0], 0,
    (xy - wz) * s[1], (1 - (xx + zz)) * s[1], (yz + wx) * s[1], 0,
    (xz + wy) * s[2], (yz - wx) * s[2], (1 - (xx + yy)) * s[2], 0,
    p[0], p[1], p[2], 1,
  ])
}

function m4Mul(a: M4, b: M4): M4 {
  const out = new Float32Array(16)
  for (let c = 0; c < 4; c++) {
    for (let r = 0; r < 4; r++) {
      out[c * 4 + r] =
        a[r] * b[c * 4] +
        a[4 + r] * b[c * 4 + 1] +
        a[8 + r] * b[c * 4 + 2] +
        a[12 + r] * b[c * 4 + 3]
    }
  }
  return out
}

// --- bones ------------------------------------------------------------------

interface Bone {
  index: number
  rest: V3
  p: V3
  q: Q4
  /** Local transform written by `commit()`. */
  localPos: V3
  localQuat: Q4
  localScale: V3
  parent: Bone | null
  offset(h?: number, u?: number, f?: number): void
  commit(): void
}

function makeBone(model: GLBModel, name: string, parent: Bone | null): Bone {
  const index = model.nodes.findIndex((n) => n.name === name)
  if (index < 0) throw new Error(`Gardener-Rig.glb is missing joint ${name}`)
  const node = model.nodes[index]
  const rest: V3 = [node.translation[0], node.translation[1], node.translation[2]]
  const bone: Bone = {
    index,
    rest,
    p: [0, 0, 0],
    q: [0, 0, 0, 1],
    localPos: [0, 0, 0],
    localQuat: [0, 0, 0, 1],
    localScale: [1, 1, 1],
    parent,
    offset(h = 0, u = 0, f = 0) {
      let p: V3 = [rest[0] + h, rest[1] + u, rest[2] + f]
      if (parent) {
        const r = qRotate(parent.q, p)
        p = [r[0] + parent.p[0], r[1] + parent.p[1], r[2] + parent.p[2]]
      }
      bone.p = p
    },
    commit() {
      if (!parent) {
        bone.localPos = [bone.p[0], bone.p[1], bone.p[2]]
        bone.localQuat = [bone.q[0], bone.q[1], bone.q[2], bone.q[3]]
        return
      }
      const inv = qInv(parent.q)
      const d: V3 = [bone.p[0] - parent.p[0], bone.p[1] - parent.p[1], bone.p[2] - parent.p[2]]
      bone.localPos = qRotate(inv, d)
      bone.localQuat = qMul(inv, bone.q)
    },
  }
  return bone
}

interface IkChain {
  a: Bone
  b: Bone
  c: Bone
  solve(x: number, y: number, z: number, extra?: number): void
}

function makeIk(model: GLBModel, sign: number, parent: Bone, names: string[]): IkChain {
  const suffix = sign > 0 ? 'L' : 'R'
  const a = makeBone(model, names[0] + suffix, parent)
  const b = makeBone(model, names[1] + suffix, a)
  const c = makeBone(model, names[2] + suffix, b)
  const restB: V3 = [b.rest[0], b.rest[1], b.rest[2]]
  const restC: V3 = [c.rest[0], c.rest[1], c.rest[2]]
  const lenB = Math.hypot(restB[0], restB[1], restB[2])
  const lenC = Math.hypot(restC[0], restC[1], restC[2])
  const dirB: V3 = [restB[0] / lenB, restB[1] / lenB, restB[2] / lenB]
  const dirC: V3 = [restC[0] / lenC, restC[1] / lenC, restC[2] / lenC]

  const solve = (x: number, y: number, z: number, extra = 0): void => {
    let ux = c.p[0] - a.p[0], uy = c.p[1] - a.p[1], uz = c.p[2] - a.p[2]
    const dist = Math.max(1e-4, Math.hypot(ux, uy, uz))
    ux /= dist; uy /= dist; uz /= dist
    // Pole vector: the requested direction, orthogonalised against the chain.
    let fx = x, fy = y, fz = z
    const dot = fx * ux + fy * uy + fz * uz
    fx -= ux * dot; fy -= uy * dot; fz -= uz * dot
    const fl = Math.hypot(fx, fy, fz) || 1
    fx /= fl; fy /= fl; fz /= fl
    const along = clamp((lenB * lenB - lenC * lenC + dist * dist) / (2 * dist), 0, dist)
    const bend = Math.sqrt(Math.max(3e-5, lenB * lenB - along * along))
    b.p = [
      a.p[0] + ux * along + fx * bend + extra,
      a.p[1] + uy * along + fy * bend,
      a.p[2] + uz * along + fz * bend,
    ]
    const ab: V3 = [b.p[0] - a.p[0], b.p[1] - a.p[1], b.p[2] - a.p[2]]
    const abl = Math.hypot(ab[0], ab[1], ab[2]) || 1
    a.q = qFromUnitVectors(dirB, [ab[0] / abl, ab[1] / abl, ab[2] / abl])
    const bc: V3 = [c.p[0] - b.p[0], c.p[1] - b.p[1], c.p[2] - b.p[2]]
    const bcl = Math.hypot(bc[0], bc[1], bc[2]) || 1
    b.q = qFromUnitVectors(dirC, [bc[0] / bcl, bc[1] / bcl, bc[2] / bcl])
    a.commit()
    b.commit()
    c.commit()
  }
  return { a, b, c, solve }
}

// --- rig --------------------------------------------------------------------

export interface RigPose {
  time?: number
  walk?: number
  phase?: number
  hold?: number
  reach?: number
  bend?: number
  cheer?: number
  potY?: number
  potZ?: number
}

export interface GardenerRig {
  /** Skinned geometry for the vertex-coloured prims (Hair, Eyes, Skin, Cloth). */
  colorGeo: Geo
  /** Skinned geometry per brocade prim (3 textured meshes). */
  brocadeGeos: Geo[]
  /** Brocade textures, one per prim. */
  brocadeTextures: (unknown | undefined)[]
  /** Apply a pose and re-skin all geometries. */
  pose(p: RigPose): void
}

interface SkinnedPrim {
  geo: Geo
  joints: Uint16Array
  weights: Float32Array
  basePos: Float32Array
  baseNorm: Float32Array
  /** Vertex offset into the output arrays. */
  offset: number
  /** Arrays the skinned output is written into. */
  outPos: Float32Array
  outNorm: Float32Array
}

export function createGardenerRig(model: GLBModel): GardenerRig {
  const hips = makeBone(model, 'Hips', null)
  const chest = makeBone(model, 'Chest', hips)
  const head = makeBone(model, 'Head', chest)
  const blink = makeBone(model, 'Blink', head)

  const sides = [-1, 1].map((sign) => {
    const suffix = sign > 0 ? 'L' : 'R'
    const clavicle = makeBone(model, 'Clavicle' + suffix, chest)
    const arm = makeIk(model, sign, clavicle, ['Arm', 'Fore', 'Hand'])
    const leg = makeIk(model, sign, hips, ['Thigh', 'Calf', 'Foot'])
    const fingers = makeBone(model, 'Fingers' + suffix, arm.c)
    // Palm orientation: basis from the hand's rest axes.
    const basis = (w: V3, t: V3): Q4 => {
      const wl = Math.hypot(w[0], w[1], w[2]) || 1
      const wn: V3 = [w[0] / wl, w[1] / wl, w[2] / wl]
      const r: V3 = [
        (wn[1] * t[2] - wn[2] * t[1]) * sign,
        (wn[2] * t[0] - wn[0] * t[2]) * sign,
        (wn[0] * t[1] - wn[1] * t[0]) * sign,
      ]
      const rl = Math.hypot(r[0], r[1], r[2]) || 1
      r[0] /= rl; r[1] /= rl; r[2] /= rl
      const tt: V3 = [
        (r[1] * wn[2] - r[2] * wn[1]) * sign,
        (r[2] * wn[0] - r[0] * wn[2]) * sign,
        (r[0] * wn[1] - r[1] * wn[0]) * sign,
      ]
      return qFromBasis(wn, tt, r)
    }
    const v = basis([0.617 * sign, -0.787, 0], [0.787 * sign, 0.617, 0])
    const g = basis([0.017 * sign, 0.085, 0.993], [0.99 * sign, -0.03, -0.017])
    const palm = qMul(g, qInv(v))
    return { sign, clavicle, arm, leg, fingers, palm }
  })

  const bones: Bone[] = [hips, chest, head, blink]
  for (const s of sides) {
    bones.push(s.clavicle, s.arm.a, s.arm.b, s.arm.c, s.leg.a, s.leg.b, s.leg.c, s.fingers)
  }

  // --- skinned primitives ---
  // Vertex-coloured prims merge into one geometry; textured prims stay
  // separate (each has its own texture).
  const colorPrims: SkinnedPrim[] = []
  const brocadePrims: SkinnedPrim[] = []
  const brocadeTextures: (unknown | undefined)[] = []
  for (const prim of model.primitives) {
    if (!prim.joints || !prim.weights) continue
    const geo: Geo = {
      vertices: new Float32Array(prim.vertices),
      normals: prim.normals ? new Float32Array(prim.normals) : undefined,
      colors: prim.vertexColors ? new Float32Array(prim.vertexColors) : undefined,
      uv: prim.uvs,
      indices: prim.indices,
    }
    const entry: SkinnedPrim = {
      geo,
      joints: prim.joints,
      weights: prim.weights,
      basePos: new Float32Array(prim.vertices),
      baseNorm: prim.normals ? new Float32Array(prim.normals) : new Float32Array(prim.vertices.length),
      offset: 0,
      outPos: geo.vertices,
      outNorm: geo.normals ?? new Float32Array(prim.vertices.length),
    }
    if (prim.vertexColors) colorPrims.push(entry)
    else {
      brocadePrims.push(entry)
      brocadeTextures.push(prim.material?.texture)
    }
  }

  const colorGeo = mergeSkinned(colorPrims)
  const brocadeGeos = brocadePrims.map((p) => p.geo)

  const skin = model.skin
  if (!skin) throw new Error('Gardener-Rig.glb has no skin')
  const jointNodes = skin.joints
  const ibm = skin.inverseBindMatrices

  // World matrices per joint, indexed by joint order.
  const world: M4[] = jointNodes.map(() => m4Identity())
  const boneMatrices: M4[] = jointNodes.map(() => m4Identity())

  const computeWorld = (bone: Bone): M4 => {
    const local = m4Compose(bone.localPos, bone.localQuat, bone.localScale)
    const w = bone.parent ? m4Mul(computeWorld(bone.parent), local) : local
    const j = jointNodes.indexOf(bone.index)
    if (j >= 0) world[j] = w
    return w
  }

  const skinPrim = (p: SkinnedPrim): void => {
    const { joints, weights, basePos, baseNorm, offset, outPos, outNorm } = p
    const count = basePos.length / 3
    for (let i = 0; i < count; i++) {
      let px = 0, py = 0, pz = 0
      let nx = 0, ny = 0, nz = 0
      const bx = basePos[i * 3], by = basePos[i * 3 + 1], bz = basePos[i * 3 + 2]
      const n0x = baseNorm[i * 3], n0y = baseNorm[i * 3 + 1], n0z = baseNorm[i * 3 + 2]
      for (let k = 0; k < 4; k++) {
        const w = weights[i * 4 + k]
        if (w === 0) continue
        const m = boneMatrices[joints[i * 4 + k]]
        px += w * (m[0] * bx + m[4] * by + m[8] * bz + m[12])
        py += w * (m[1] * bx + m[5] * by + m[9] * bz + m[13])
        pz += w * (m[2] * bx + m[6] * by + m[10] * bz + m[14])
        nx += w * (m[0] * n0x + m[4] * n0y + m[8] * n0z)
        ny += w * (m[1] * n0x + m[5] * n0y + m[9] * n0z)
        nz += w * (m[2] * n0x + m[6] * n0y + m[10] * n0z)
      }
      const o = (offset + i) * 3
      outPos[o] = px
      outPos[o + 1] = py
      outPos[o + 2] = pz
      const nl = Math.hypot(nx, ny, nz) || 1
      outNorm[o] = nx / nl
      outNorm[o + 1] = ny / nl
      outNorm[o + 2] = nz / nl
    }
  }

  const pose = (params: RigPose = {}): void => {
    const time = params.time ?? 0
    const walk = params.walk ?? 0
    const phase = params.phase ?? 0
    const hold = params.hold ?? 0
    const reach = params.reach ?? 0
    const bend = params.bend ?? 0
    const cheer = params.cheer ?? 0
    const potY = params.potY ?? 0.23
    const potZ = params.potZ ?? 0.47

    const sinPhase = Math.sin(phase)
    const cosPhase = Math.cos(phase)
    const sinT = Math.sin(time * 2.36)
    const sinR = Math.sin(time * 12.4)
    const y = walk * (1 - 0.6 * hold)
    const S = 0.064 * cheer * (0.82 + 0.18 * sinR)
    const P = 0.107 * bend + 0.016 * hold + (0.009 + 0.012 * cosPhase * cosPhase) * walk
    const I = 0.017 * sinPhase * y + 0.003 * Math.sin(time * 1.6) * (1 - hold)

    hips.offset(I, S - P, -0.018 * bend - 0.035 * hold)
    hips.q = qFromEuler(0, 0.074 * cosPhase * y, 0.027 * sinPhase * y)
    hips.commit()

    const z = 0.453 * bend - 0.036 * hold + 0.064 * walk * (1 - 0.67 * hold) + sinT * 0.011
    chest.offset(0, sinT * 0.003, 0)
    chest.q = qFromEuler(z, -0.126 * cosPhase * y, -0.042 * sinPhase * y)
    chest.commit()

    head.offset()
    head.q = qFromEuler(
      -0.127 + bend * 0.25 + 0.056 * hold + 0.029 * sinPhase * sinPhase * walk - 0.14 * cheer + 0.014 * sinT,
      0.064 * Math.sin(time * 1.65) * (1 - hold) - 0.055 * cosPhase * walk,
      0.026 * Math.sin(time * 1.8) - 0.053 * sinPhase * walk + cheer * sinR * 0.083
    )
    head.commit()

    const H = Math.abs(((time + 0.94) % 3.83) - 1.92)
    blink.localScale = [1, 0.08 + 0.92 * smoothstep(H, 0.026, 0.104), 1]

    for (const { sign, clavicle, arm, leg, fingers, palm } of sides) {
      const xe = sign * cosPhase * walk
      const Fe = Math.max(0, sinPhase * sign) * walk
      const Q = 0.093 - 0.021 * hold

      leg.a.offset()
      leg.c.p = [sign * (0.115 + 0.012 * bend), 0.081 + 0.054 * Fe + S, -xe * Q]
      leg.c.q = qFromAxisAngle(0, 1, 0, 0.15 * cosPhase * Fe + 0.11 * S)
      leg.solve(sign * (0.12 + 0.28 * bend), 0.06, 1)

      clavicle.offset(sign * 0.014 * hold, -0.059 * hold - 0.027 * bend + 0.018 * cheer, 0.138 * hold + 0.022 * bend)
      clavicle.q = [chest.q[0], chest.q[1], chest.q[2], chest.q[3]]
      clavicle.commit()

      arm.a.offset()
      const J = sign * (0.286 + 0.012 * sinT + 0.015 * walk)
      arm.c.p = [
        J + I,
        0.666 - P - 0.233 + 0.016 * xe * xe + S,
        0.007 + 0.101 * xe + 0.006 * Math.sin(time * 1.95 + sign),
      ]
      const X = 0.472 + (1.665 + 0.17 * sinR * sign) * cheer
      const cheerTarget: V3 = [
        0.17 * sign + 0.253 * Math.sin(X) * sign,
        0.666 - P + S - 0.253 * Math.cos(X),
        0.085 + 0.023 * sinR,
      ]
      arm.c.p = [
        lerp(arm.c.p[0], cheerTarget[0], cheer),
        lerp(arm.c.p[1], cheerTarget[1], cheer),
        lerp(arm.c.p[2], cheerTarget[2], cheer),
      ]
      const holdQ = qFromEuler(-0.285 * xe, 0, sign * (-0.247 + 1.92 * cheer))
      const holdTarget: V3 = [
        sign * (0.243 + 0.069 * (1 - hold)),
        potY + 0.157,
        clamp(potZ, 0.31, 0.54) - 0.166 + 0.003 * reach,
      ]
      arm.c.p = [
        lerp(arm.c.p[0], holdTarget[0], hold),
        lerp(arm.c.p[1], holdTarget[1], hold),
        lerp(arm.c.p[2], holdTarget[2], hold),
      ]
      arm.c.q = qSlerp(holdQ, palm, hold)
      arm.solve(sign * (1 + 0.34 * hold), -0.38 - 0.86 * hold, -0.47, sign * 0.064 * hold)

      fingers.offset()
      fingers.q = qMul(arm.c.q, qFromAxisAngle(0, 0, 1, -sign * 0.105 * hold))
      fingers.commit()
    }

    // World matrices + skinning matrices.
    for (const b of bones) computeWorld(b)
    for (let j = 0; j < jointNodes.length; j++) {
      const ib = new Float32Array(16)
      for (let k = 0; k < 16; k++) ib[k] = ibm[j * 16 + k]
      boneMatrices[j] = m4Mul(world[j], ib)
    }
    for (const p of colorPrims) skinPrim(p)
    for (const p of brocadePrims) skinPrim(p)
  }

  pose()

  return { colorGeo, brocadeGeos, brocadeTextures, pose }
}

function qFromBasis(x: V3, y: V3, z: V3): Q4 {
  // Rotation matrix with columns x, y, z → quaternion.
  const m00 = x[0], m01 = y[0], m02 = z[0]
  const m10 = x[1], m11 = y[1], m12 = z[1]
  const m20 = x[2], m21 = y[2], m22 = z[2]
  const trace = m00 + m11 + m22
  if (trace > 0) {
    const s = 0.5 / Math.sqrt(trace + 1)
    return [(m21 - m12) * s, (m02 - m20) * s, (m10 - m01) * s, 0.25 / s]
  }
  if (m00 > m11 && m00 > m22) {
    const s = 2 * Math.sqrt(1 + m00 - m11 - m22)
    return [0.25 * s, (m01 + m10) / s, (m02 + m20) / s, (m21 - m12) / s]
  }
  if (m11 > m22) {
    const s = 2 * Math.sqrt(1 + m11 - m00 - m22)
    return [(m01 + m10) / s, 0.25 * s, (m12 + m21) / s, (m02 - m20) / s]
  }
  const s = 2 * Math.sqrt(1 + m22 - m00 - m11)
  return [(m02 + m20) / s, (m12 + m21) / s, 0.25 * s, (m10 - m01) / s]
}

function mergeSkinned(prims: SkinnedPrim[]): Geo {
  if (prims.length === 1) {
    prims[0].offset = 0
    prims[0].outPos = prims[0].geo.vertices
    prims[0].outNorm = prims[0].geo.normals ?? new Float32Array(prims[0].geo.vertices.length)
    return prims[0].geo
  }
  let totalVerts = 0
  let totalIdx = 0
  for (const p of prims) {
    totalVerts += p.geo.vertices.length / 3
    totalIdx += p.geo.indices ? p.geo.indices.length : p.geo.vertices.length / 3
  }
  const vertices = new Float32Array(totalVerts * 3)
  const normals = new Float32Array(totalVerts * 3)
  const colors = new Float32Array(totalVerts * 3)
  const indices = new Uint32Array(totalIdx)
  let vo = 0
  let io = 0
  for (const p of prims) {
    const vc = p.geo.vertices.length / 3
    vertices.set(p.geo.vertices, vo * 3)
    if (p.geo.normals) normals.set(p.geo.normals, vo * 3)
    if (p.geo.colors) colors.set(p.geo.colors, vo * 3)
    if (p.geo.indices) {
      for (let i = 0; i < p.geo.indices.length; i++) indices[io + i] = p.geo.indices[i] + vo
      io += p.geo.indices.length
    } else {
      for (let i = 0; i < vc; i++) indices[io + i] = vo + i
      io += vc
    }
    // Skinning writes straight into the merged arrays.
    p.offset = vo
    p.outPos = vertices
    p.outNorm = normals
    vo += vc
  }
  return { vertices, normals, colors, indices }
}
