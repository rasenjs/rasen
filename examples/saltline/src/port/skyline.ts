/**
 * Backdrop skyline and gulls — the original's `src/world/backdrop/sky.js`.
 *
 * `buildSkyline` builds the distant harbour: the container-terminal building
 * rows, the port gantry cranes, the distant cranes, tanks, warehouses, the
 * lighthouse and the far port. `buildGulls` builds the animated gull flock
 * geometry (the vertex shader lives in `lamp.tsx`).
 */

import {
  Batch,
  LampBatch,
  Vec3,
  beamGeo,
  boundingBox,
  boxGeo,
  cylGeo,
  paintRatio,
  octahedronGeo,
  railing,
  smoothNoise3D,
  rotateYGeo,
  strutGeo,
  translateGeo,
  createRandom,
  vmat,
  type BatchLike,
  type BuiltBatch,
  type Geo,
  type MatRef,
  type RGB,
} from './backdrop-geometry.ts'
import { buildCrane, buildDistantCrane } from './cranes.ts'

const CONTAINER_COLORS: RGB[] = [
  8200729, 8200729, 6957596, 2047846, 2047846, 2307146, 2906692, 2906692,
  11751962, 9062946, 5922920, 5922920, 4146764, 2055523, 10121752, 8093308,
  6962468, 6962468,
].map((i) => paintRatio(i))

const CONTAINER_PAINT_COLORS: RGB[] = [
  [0.6, 0.17, 0.13],
  [0.17, 0.29, 0.5],
  [0.2, 0.42, 0.3],
  [0.76, 0.35, 0.12],
  [0.78, 0.6, 0.16],
  [0.8, 0.81, 0.78],
  [0.4, 0.43, 0.47],
  [0.16, 0.42, 0.45],
  [0.55, 0.2, 0.15],
  [0.2, 0.3, 0.45],
]

const smoothstep = (i: number, e: number, t: number): number => {
  const n = Math.min(1, Math.max(0, (t - i) / (e - i)))
  return n * n * (3 - 2 * n)
}

const distanceFade = (i: number, e: number): number => 1 - 0.6 * smoothstep(38, 160, Math.hypot(i + 5, e))

/** Merged skyline geometry and triangle count. */
export interface SkylineResult {
  batches: BuiltBatch[]
  tris: number
}

/**
 * Build the distant harbour skyline — original minified builder.
 *
 * @param lamps - Lamp batch receiving skyline beacons
 */
export function buildSkyline(lamps: LampBatch): SkylineResult {
  const t = new Batch()
  const n = vmat('paint_white')
  const s = createRandom(90417)
  const o: RGB = [5.5, 4.3, 2.9]
  const r: RGB = [8, 0.45, 0.25]
  const a: [number, number, number] = [0, 0, 0]

  function buildingShadeColor(D: RGB, C: number, G: number, j: number, N = 1): RGB {
    const Q = smoothNoise3D(C * 0.23 + 1.3, G * 0.31, j * 0.23 + 7.7)
    const K = smoothNoise3D(C * 1.9 + 4.1, 2.2, j * 1.9 + 9.3)
    const ie = N * (0.56 + 0.52 * Q) * (0.62 + 0.38 * smoothstep(0, 5, G))
    let F = D[0] * ie
    let X = D[1] * ie
    let ne = D[2] * ie
    if (K > 0.62) {
      const re = Math.min(1, (K - 0.62) / 0.3) * 0.55
      F = F * (1 - re) + 0.3 * re * ie
      X = X * (1 - re) + 0.15 * re * ie
      ne = ne * (1 - re) + 0.08 * re * ie
    }
    a[0] = F
    a[1] = X
    a[2] = ne
    return a
  }

  const addWindowedGeo = (D: Geo | Geo[] | null, C?: RGB): void => {
    if (!D) return
    if (Array.isArray(D)) {
      for (const Q of D) addWindowedGeo(Q, C)
      return
    }
    const box = boundingBox(D)
    const j = (box.min.x + box.max.x) / 2
    const N = (box.min.z + box.max.z) / 2
    if (j < 31) {
      const Q = distanceFade(j, N)
      const count = D.vertices.length / 3
      const colors = new Float32Array(count * 3)
      for (let i = 0; i < count; i++) {
        const col = buildingShadeColor(C!, D.vertices[i * 3], D.vertices[i * 3 + 1], D.vertices[i * 3 + 2], Q)
        colors[i * 3] = col[0]
        colors[i * 3 + 1] = col[1]
        colors[i * 3 + 2] = col[2]
      }
      D.vertexColors = colors
      t.add(n, D)
    } else {
      t.add(n, D, C)
    }
  }

  const u: number[] = []
  const h: number[] = []
  const f: number[] = []
  const p: number[] = []

  function pushQuad(D: number[][], C: number[], G: number[][]): void {
    const j = D[1][0] - D[0][0]
    const N = D[1][1] - D[0][1]
    const Q = D[1][2] - D[0][2]
    const K = D[3][0] - D[0][0]
    const ie = D[3][1] - D[0][1]
    const F = D[3][2] - D[0][2]
    const X =
      (N * F - Q * ie) * C[0] + (Q * K - j * F) * C[1] + (j * ie - N * K) * C[2] < 0
    for (const ne of X ? [0, 2, 1, 0, 3, 2] : [0, 1, 2, 0, 2, 3]) {
      const re = D[ne]
      u.push(re[0], re[1], re[2])
      h.push(C[0], C[1], C[2])
      p.push(G[ne][0], G[ne][1], G[ne][2])
      if (Math.abs(C[0]) > 0.5) f.push(re[2], re[1])
      else if (Math.abs(C[1]) > 0.5) f.push(re[0], re[2])
      else f.push(re[0], re[1])
    }
  }

  const v = [0.866, -0.5, 0]

  const shadeQuad = (D: RGB, C: number[][], G: number): number[][] =>
    C.map((j) => buildingShadeColor(D, j[0], j[1], j[2], G).slice() as [number, number, number])

  function addBoxFaces(
    D: number,
    C: number,
    G: number,
    j: number,
    N: number,
    Q: number,
    K: RGB,
    ie: string,
    F: number
  ): void {
    for (const X of ie) {
      let ne: number[][]
      let re: number[]
      if (X === 'E') {
        ne = [
          [j, C, Q],
          [j, C, G],
          [j, N, G],
          [j, N, Q],
        ]
        re = v
      } else if (X === 'W') {
        ne = [
          [D, C, G],
          [D, C, Q],
          [D, N, Q],
          [D, N, G],
        ]
        re = [-1, 0, 0]
      } else if (X === 'S') {
        ne = [
          [D, C, Q],
          [j, C, Q],
          [j, N, Q],
          [D, N, Q],
        ]
        re = [0, 0, 1]
      } else if (X === 'N') {
        ne = [
          [j, C, G],
          [D, C, G],
          [D, N, G],
          [j, N, G],
        ]
        re = [0, 0, -1]
      } else {
        ne = [
          [D, N, Q],
          [j, N, Q],
          [j, N, G],
          [D, N, G],
        ]
        re = [0, 1, 0]
      }
      const $ = shadeQuad(K, ne, X === 'T' ? F * 0.8 : X === 'E' ? F * 0.92 : F)
      if (C < 0.1 && X !== 'T') {
        for (const ue of [0, 1]) {
          $[ue][0] *= 0.62
          $[ue][1] *= 0.62
          $[ue][2] *= 0.62
        }
      }
      pushQuad(ne, re, $)
    }
  }

  function addContainerRow(
    D: number[],
    C: number,
    G: number,
    {
      faceZ = 0,
      ribs = false,
      doorRows = 0,
      west = false,
    }: { faceZ?: number; ribs?: boolean; doorRows?: number; west?: boolean } = {}
  ): void {
    const ie = Math.sign(G - C)
    const F: Array<{ z: number; blk: number; first: boolean }> = []
    for (let re = C, $ = 1; ie > 0 ? re < G : re > G; re += ie * 2.62, $++) {
      if ($ % 8 >= 1 && $ % 8 <= 5) {
        F.push({ z: re, blk: Math.floor($ / 8), first: $ === 1 })
      }
    }
    const X = F.map((re) =>
      D.map((ue) => {
        const ee = smoothNoise3D(ue * 0.04 + 3, 0.5, re.z * 0.05 + 7)
        let B = Math.round(0.2 + ee * 5.4 + (s() - 0.5) * 2.4)
        if (!re.first && s() < 0.07) B = 0
        return Math.max(re.first ? 2 : 0, Math.min(5, B))
      })
    )
    const ne = (re: number, $: number): number =>
      re >= 0 && re < F.length && $ >= 0 && $ < D.length ? X[re][$] : 0
    F.forEach((re, $) => {
      D.forEach((ue, me) => {
        const ee = X[$][me]
        const B = re.z
        const P = distanceFade(ue, B)
        const V = Math.max(Math.abs(ue + 5) - 40, Math.abs(B) - 30) < 55
        const Y = (L: number, Z: number): boolean =>
          L >= 0 && Z >= 0 && L < D.length && Z < D.length && Math.abs(D[L] - D[Z]) < 12.8
        for (let L = 0; L < ee; L++) {
          const Z = CONTAINER_COLORS[Math.floor(s() * CONTAINER_COLORS.length)]
          const J = 0.6 + s() * 0.4
          const oe: RGB = [Z[0] * J, Z[1] * J, Z[2] * J]
          const fe = (s() - 0.5) * 0.22
          const le = L * 2.6
          const R = ue - 6.095 + fe
          const I = ue + 6.095 + fe
          const se = B - 1.22
          const ae = B + 1.22
          let k = L === ee - 1 ? 'T' : ''
          for (const Pe of faceZ ? [faceZ] : [-1, 1]) {
            const Re = $ + Pe * ie
            if (
              !(
                Re >= 0 &&
                Re < F.length &&
                F[Re].blk === re.blk &&
                Math.abs(F[Re].z - B) < 2.7
              ) ||
              ne(Re, me) <= L
            ) {
              k += Pe > 0 ? 'S' : 'N'
            }
          }
          const ce = !(Y(me - 1, me) && ne($, me - 1) > L)
          const ve = !west && !(Y(me + 1, me) && ne($, me + 1) > L)
          if (ce) k += 'E'
          if (ve) k += 'W'
          addBoxFaces(R, le, se, I, le + 2.59, ae, oe, k, P)
          const _e: RGB = [oe[0] * 0.45, oe[1] * 0.45, oe[2] * 0.45]
          const Te = re.first
            ? faceZ
              ? [faceZ]
              : [-ie]
            : me === 0 && west && Math.abs(B) < 42
              ? [-1, 1].filter((Pe) => k.includes(Pe > 0 ? 'S' : 'N'))
              : []
          if (ribs && V && Te.length) {
            for (const Re of Te) {
              const Fe = Re > 0 ? ae : se
              const ze = Fe + Re * 0.04
              const We = le + 0.15
              const Ne = le + 2.45
              const dt: RGB = [oe[0] * 0.7, oe[1] * 0.7, oe[2] * 0.7]
              for (let xe = R + 0.24; xe < I - 0.3; xe += 0.575) {
                let Ie = [
                  [xe, We, Fe],
                  [xe + 0.07, We, ze],
                  [xe + 0.07, Ne, ze],
                  [xe, Ne, Fe],
                ]
                pushQuad(Ie, [-0.5, 0, Re * 0.87], shadeQuad(dt, Ie, P))
                Ie = [
                  [xe + 0.07, We, ze],
                  [xe + 0.2, We, ze],
                  [xe + 0.2, Ne, ze],
                  [xe + 0.07, Ne, ze],
                ]
                pushQuad(Ie, [0, 0, Re], shadeQuad(oe, Ie, P))
                Ie = [
                  [xe + 0.2, We, ze],
                  [xe + 0.27, We, Fe],
                  [xe + 0.27, Ne, Fe],
                  [xe + 0.2, Ne, ze],
                ]
                pushQuad(Ie, [0.42, -0.52, Re * 0.74], shadeQuad(dt, Ie, P))
              }
              for (const [xe, Ie] of [
                [le, We],
                [Ne, le + 2.59],
              ]) {
                const Be = Fe + Re * 0.05
                let Xe = [
                  [R, xe, Be],
                  [I, xe, Be],
                  [I, Ie, Be],
                  [R, Ie, Be],
                ]
                pushQuad(Xe, [0, 0, Re], shadeQuad(_e, Xe, P))
                Xe = [
                  [R, Ie, Fe],
                  [I, Ie, Fe],
                  [I, Ie, Be],
                  [R, Ie, Be],
                ]
                pushQuad(Xe, [0, xe === le ? 1 : -1, 0], shadeQuad(_e, Xe, P))
              }
            }
          }
          if (ce && me === 0 && $ < doorRows) {
            const Pe = I + 0.03
            const Re = I + 0.055
            const Fe = le + 0.02
            const ze = le + 2.57
            const We: RGB = [oe[0] * 0.55, oe[1] * 0.55, oe[2] * 0.55]
            const Ne: RGB = [0.34, 0.35, 0.36]
            const dt: RGB = [0.05, 0.05, 0.055]
            const xe = (
              Ie: number,
              Be: number,
              Xe: number,
              Me: number,
              we: number,
              be: RGB
            ) => {
              const Oe = [
                [Ie, Me, Xe],
                [Ie, Me, Be],
                [Ie, we, Be],
                [Ie, we, Xe],
              ]
              const pt = shadeQuad(be, Oe, P)
              if (le < 0.1 && Me < 0.3) {
                for (const ut of [0, 1]) {
                  pt[ut][0] *= 0.62
                  pt[ut][1] *= 0.62
                  pt[ut][2] *= 0.62
                }
              }
              pushQuad(Oe, v, pt)
            }
            xe(Pe, se, se + 0.13, Fe, ze, We)
            xe(Pe, ae - 0.13, ae, Fe, ze, We)
            xe(Pe, se + 0.13, ae - 0.13, le, le + 0.15, We)
            xe(Pe, se + 0.13, ae - 0.13, le + 2.44, le + 2.59, We)
            xe(Pe, B - 0.018, B + 0.018, le + 0.15, le + 2.44, dt)
            for (const Ie of [-0.8, -0.32, 0.32, 0.8]) {
              xe(Re, B + Ie - 0.024, B + Ie + 0.024, le + 0.1, le + 2.5, Ne)
              if ($ < 8) {
                for (const Be of [0.32, 2.2]) {
                  xe(Re + 0.01, B + Ie - 0.07, B + Ie + 0.07, le + Be, le + Be + 0.09, Ne)
                }
              }
            }
            if ($ < 8) {
              for (const Ie of [-0.56, 0.56]) {
                xe(Re + 0.01, B + Ie - 0.1, B + Ie + 0.1, le + 1.02, le + 1.1, Ne)
              }
            }
          }
        }
      })
    })
  }

  const b = [-48.6, -61.2, -73.8, -90.5, -103.1, -115.7, -132, -144.6]
  const m = [6.3, -6.3, -18.9, -31.5]
  addContainerRow(b, -4.9, -112, { ribs: true, doorRows: 15, west: true })
  addContainerRow(b, 14.9, 112, { ribs: true, doorRows: 15, west: true })
  addContainerRow(m, -36.4, -110, { faceZ: 1, ribs: true, doorRows: 12 })
  addContainerRow(m, 33.9, 110, { faceZ: -1, ribs: true, doorRows: 12 })
  {
    const D: Geo = {
      vertices: new Float32Array(u),
      normals: new Float32Array(h),
      uv: new Float32Array(f),
      vertexColors: new Float32Array(p),
    }
    t.add(n, D)
  }

  const A = paintRatio(5922920, 0.85)
  const _: RGB = [0.1, 0.1, 0.11]
  const M: RGB = [0.36, 0.38, 0.4]
  const E = paintRatio(12159516, 0.5)
  const w: RGB = [0.5, 0.5, 0.48]

  const z: BatchLike = {
    add: (_material: MatRef | null | undefined, geo: Geo | Geo[] | null | undefined, tint?: RGB) => {
      addWindowedGeo(geo ?? null, tint)
    },
  }

  function addPortGantry(D: number, C: number, G: RGB, j: number, N: number): void {
    const K = G
    const ie: RGB = [K[0] * 0.7, K[1] * 0.7, K[2] * 0.7]
    for (const ne of [-1, 1]) {
      const re = C + ne * 9.5
      for (const $ of [-1, 1]) {
        const ue = D + $ * 7.5
        addWindowedGeo(boxGeo(ue - 1.5, 0.05, re - 0.28, ue + 1.5, 0.8, re + 0.28), _)
        addWindowedGeo(boxGeo(ue - 0.36, 0.8, re - 0.36, ue + 0.36, 19.1, re + 0.36), K)
        addWindowedGeo(boxGeo(ue - 0.4, 6.9, re - 0.4, ue + 0.4, 7, re + 0.4), ie)
        addWindowedGeo(boxGeo(ue - 0.4, 13, re - 0.4, ue + 0.4, 13.1, re + 0.4), ie)
        addWindowedGeo(beamGeo(new Vec3(ue, 14.6, re), new Vec3(ue - $ * 3.2, 19.1, re), 0.3, 0.3), K)
      }
      addWindowedGeo(boxGeo(D - 9.3, 0.8, re - 0.4, D + 9.3, 1.7, re + 0.4), K)
      addWindowedGeo(boxGeo(D - 8, 19.1, re - 0.45, D + 8, 20.2, re + 0.45), K)
      addWindowedGeo(boxGeo(D - 2.4, 1.7, re - 0.5, D + 0.8, 3.9, re + 0.5), w)
    }
    for (const ne of [-1, 1]) {
      const re = D + ne * 3.3
      const $ = C - 9.5 - 5.6
      const ue = C + 9.5 + 5.6
      addWindowedGeo(boxGeo(re - 0.45, 20.2, $, re + 0.45, 21.9, ue), K)
      for (let me = $ + 4.4; me < ue; me += 4.4) {
        addWindowedGeo(boxGeo(re - 0.48, 20.15, me - 0.03, re + 0.48, 21.95, me + 0.03), ie)
      }
      addWindowedGeo(boxGeo(re + ne * 0.45, 21, $, re + ne * 1.3, 21.05, ue), M)
      railing(
        z,
        null,
        [new Vec3(re + ne * 1.27, 21.05, $), new Vec3(re + ne * 1.27, 21.05, ue)],
        { postSpacing: 3.3, radius: 0.035, midRail: false, tint: E }
      )
      addWindowedGeo(strutGeo(new Vec3(re, 20.2, C - 9.5 + 0.5), new Vec3(re, 20.2, C + 9.5 - 0.5), 0.05, 4), _)
    }
    for (const ne of [C - 9.5 - 5.4, C + 9.5 + 5.4]) {
      addWindowedGeo(boxGeo(D - 3.3, 20.4, ne - 0.25, D + 3.3, 21.7, ne + 0.25), K)
    }
    const F = C + j
    addWindowedGeo(boxGeo(D - 4, 21.9, F - 2.3, D + 4, 22.5, F + 2.3), E)
    addWindowedGeo(boxGeo(D - 2.6, 22.5, F - 1.7, D + 1.4, 24.5, F + 1.7), w)
    addWindowedGeo(boxGeo(D + 1.8, 22.5, F - 0.9, D + 3.4, 23.3, F + 0.9), _)
    addWindowedGeo(boxGeo(D + 4.3, 17.2, F - 1, D + 6.1, 19.5, F + 1), w)
    addWindowedGeo(boxGeo(D + 4.4, 18.2, F - 1.02, D + 6.12, 19.2, F + 1.02), [0.08, 0.1, 0.12])
    for (const ne of [-0.9, 0.9]) {
      addWindowedGeo(boxGeo(D + 4.9, 19.5, F + ne - 0.06, D + 5.05, 21.9, F + ne + 0.06), E)
    }
    const X = 21.9 - N
    for (const ne of [-2.2, 2.2]) {
      for (const re of [-0.8, 0.8]) {
        addWindowedGeo(strutGeo(new Vec3(D + ne, 21.9, F + re), new Vec3(D + ne, X, F + re), 0.03, 4), _)
      }
    }
    addWindowedGeo(boxGeo(D - 6.1, X - 0.4, F - 1.22, D + 6.1, X, F + 1.22), E)
    addWindowedGeo(boxGeo(D - 2.4, X, F - 0.9, D + 2.4, X + 0.5, F + 0.9), E)
    {
      const ne = D - 7.5 - 0.5
      const re = C - 9.5
      let $ = 1.7
      for (let ue = 0; ue < 6; ue++) {
        const me = re + (ue % 2 ? 1.9 : -1.9)
        const ee = re + (ue % 2 ? -1.9 : 1.9)
        const B = Math.min(20.2, $ + 3.1)
        addWindowedGeo(beamGeo(new Vec3(ne, $, me), new Vec3(ne, B, ee), 0.6, 0.07), M)
        addWindowedGeo(strutGeo(new Vec3(ne - 0.3, $ + 1, me), new Vec3(ne - 0.3, B + 1, ee), 0.03, 4), E)
        addWindowedGeo(boxGeo(ne - 0.35, B - 0.04, ee - 0.5, ne + 0.35, B, ee + 0.5), M)
        $ = B
      }
      for (const ue of [-2.4, 2.4]) {
        addWindowedGeo(boxGeo(ne - 0.3, 1.7, re + ue - 0.05, ne - 0.2, 20.2, re + ue + 0.05), ie)
      }
      addWindowedGeo(cylGeo(1.25, 1.25, 0.5, 'z', D + 7.5 + 1, 3.3, C + 9.5 + 0.9, 12), E)
      addWindowedGeo(cylGeo(0.5, 0.5, 0.6, 'z', D + 7.5 + 1, 3.3, C + 9.5 + 0.9, 8), _)
      for (const ue of [-0.2, 0.2]) {
        addWindowedGeo(
          strutGeo(
            new Vec3(D + 7.5 + 0.45, 1.7, C - 9.5 + ue),
            new Vec3(D + 7.5 + 0.45, 20.2, C - 9.5 + ue),
            0.022,
            4
          ),
          M
        )
      }
    }
    lamps.add(octahedronGeo(D, 24.9, F, 0.3), r, 3.1, s(), 0.4)
    lamps.add(octahedronGeo(D - 3.3, 20, C - 4, 0.24), o, 0)
    lamps.add(octahedronGeo(D + 3.3, 20, C + 4, 0.24), o, 0)
  }

  const H = paintRatio(6172444, 0.7)
  addPortGantry(-61, -52.06, A, -3, 4.5)
  addPortGantry(-61, 41.1, H, 5, 9)
  addPortGantry(-103, -10.14, H, 2, 3)
  addPortGantry(-6, -62.6, A, -6, 7)
  addPortGantry(-12, 60.1, A, 4, 5)

  for (const [D, C, G] of [
    [-67.5, -22, 32],
    [-67.5, 31, 32],
    [-122, 4, 34],
    [-12.6, -53, 30],
    [-12.6, 51, 30],
    [-140, -84, 34],
    [-96, 96, 34],
    [0.2, -100, 30],
    [-52, -70, 28],
    [-55, 72, 28],
    [-84, -45, 34],
    [-84, 24, 34],
    [-25, -84, 30],
    [-28, 90, 30],
    [-120, 60, 34],
    [10.5, 49, 26],
  ] as Array<[number, number, number]>) {
    addWindowedGeo(cylGeo(0.14, 0.3, G, 'y', D, G / 2, C, 6), M)
    addWindowedGeo(cylGeo(1.5, 1.5, 0.18, 'y', D, G - 0.5, C, 8), _)
    for (const [j, N] of [
      [-1.4, 0],
      [1.4, 0],
      [0, -1.4],
      [0, 1.4],
    ] as Array<[number, number]>) {
      addWindowedGeo(boxGeo(D + j - 0.25, G - 0.95, C + N - 0.25, D + j + 0.25, G - 0.6, C + N + 0.25), _)
      lamps.add(octahedronGeo(D + j, G - 1.05, C + N, 0.2), o, 0)
    }
  }

  for (const [D, C, G] of [
    [-158, -30, 62],
    [-76, -128, 48],
    [-150, 104, 54],
  ] as Array<[number, number, number]>) {
    const N: Array<[number, number]> = [
      [-1.1, -0.638],
      [1.1, -0.638],
      [0, 1.265],
    ]
    for (const [Q, K] of N) {
      addWindowedGeo(strutGeo(new Vec3(D + Q, 0, C + K), new Vec3(D + Q * 0.3, G, C + K * 0.3), 0.07, 4), [0.42, 0.14, 0.1])
    }
    for (let Q = 3, K = 0; Q < G; Q += 6, K++) {
      for (let ie = 0; ie < 3; ie++) {
        const F = N[ie]
        const X = N[(ie + 1) % 3]
        const ne = 1 - (0.7 * Q) / G
        const re = 1 - (0.7 * Math.min(G, Q + 6)) / G
        addWindowedGeo(
          strutGeo(
            new Vec3(D + F[0] * ne, Q, C + F[1] * ne),
            new Vec3(D + X[0] * re, Math.min(G, Q + 6), C + X[1] * re),
            0.04,
            3
          ),
          K % 2 ? w : [0.42, 0.14, 0.1]
        )
      }
    }
    for (const Q of [0.5, 2.6, 4.7]) {
      addWindowedGeo(
        strutGeo(
          new Vec3(D, G * 0.72, C),
          new Vec3(D + Math.cos(Q) * G * 0.5, 0, C + Math.sin(Q) * G * 0.5),
          0.025,
          3
        ),
        _
      )
    }
    addWindowedGeo(strutGeo(new Vec3(D, G, C), new Vec3(D, G + 5, C), 0.04, 3), _)
    addWindowedGeo(boxGeo(D - 0.9, G * 0.8, C - 0.25, D + 0.9, G * 0.8 + 1.6, C + 0.25), w)
    lamps.add(octahedronGeo(D, G + 0.4, C, 0.35), r, 2.4, s(), 0.45)
    lamps.add(octahedronGeo(D, G * 0.55, C, 0.28), r, 0)
  }

  for (const [D, C, G] of [
    [-178, -70, 90],
    [-182, 40, 110],
    [-60, -150, 70],
    [-70, 150, 80],
  ] as Array<[number, number, number]>) {
    const j = Math.abs(C) > 120
    const N = (Q: number, K: number, ie: number, F: number, X: number, ne: number, re: RGB) => {
      addWindowedGeo(
        j
          ? boxGeo(D + Q, K, C + ie, D + F, X, C + ne)
          : boxGeo(D + ie, K, C + Q, D + ne, X, C + F),
        re
      )
    }
    N(-G / 2, 0, -16, G / 2, 9.5, 16, [0.2, 0.22, 0.24])
    N(-G / 2, 9.5, -16.4, G / 2, 9.9, 16.4, [0.12, 0.12, 0.13])
    N(-G / 2, 9.9, -10, G / 2, 12.2, 10, [0.17, 0.18, 0.2])
    N(-G / 2 + 4, 12.2, -1.2, G / 2 - 4, 13.3, 1.2, [0.13, 0.13, 0.14])
    for (let Q = -G / 2 + 6; Q < G / 2 - 5; Q += 12) {
      N(Q - 0.25, 0, -16.2, Q + 0.25, 9.5, 16.2, [0.13, 0.14, 0.15])
      if ((Q | 0) % 3 === 0) {
        N(Q + 2, 0, -16.1, Q + 8, 6.2, 16.1, [0.06, 0.06, 0.07])
      }
    }
  }

  buildCrane(lamps, { into: t, mat: n, zOffset: 66 })
  ;[
    [-132, 1.15, true, [0.14, 0.17, 0.21]],
    [-186, 1.25, false, [0.14, 0.17, 0.21]],
    [-252, 1.35, true, [0.26, 0.12, 0.06]],
    [-336, 1.4, false, [0.26, 0.12, 0.06]],
    [128, 1.2, false, [0.14, 0.17, 0.21]],
    [182, 1.3, true, [0.24, 0.25, 0.27]],
    [250, 1.4, false, [0.24, 0.25, 0.27]],
    [330, 1.45, true, [0.26, 0.12, 0.06]],
  ].forEach(([D, C, G, j], N) => {
    const Q = buildDistantCrane(t, n, 23.5, D as number, {
      scale: C as number,
      up: G as boolean,
      tint: j as RGB,
    })
    lamps.add(octahedronGeo(Q[0], Q[1], Q[2], 0.45 * (C as number)), r, 2.6 + (N % 3) * 0.35, N * 0.37, 0.45)
  })
  addWindowedGeo(boxGeo(-230, -1.6, -384, 30, -0.12, 425), [0.24, 0.24, 0.25])

  function buildPortBlock(D: number, C: number, G: number, j: number, N: number, Q: RGB, K: number): void {
    addWindowedGeo(boxGeo(D, -1.6, G, C, N, j), Q)
    addWindowedGeo(boxGeo(D, -1.6, G, C, 0.8, j + 0.2), [0.42, 0.14, 0.1])
    const ie = j - G
    const F = G + ie * K
    addWindowedGeo(boxGeo(D + 2, N, F - 7, C - 2, N + 17, F + 7), [0.72, 0.73, 0.7])
    addWindowedGeo(boxGeo((D + C) / 2 - 3, N + 17, F - 5, (D + C) / 2 + 3, N + 24, F + 1), [0.2, 0.3, 0.45])
    for (let X = G + 12; X < j - 12; X += 13.2) {
      if (Math.abs(X + 6 - F) < 14) continue
      const ne = 2.6 * (2 + Math.floor(s() * 4))
      const re = CONTAINER_PAINT_COLORS[Math.floor(s() * CONTAINER_PAINT_COLORS.length)]
      addWindowedGeo(boxGeo(D + 1, N, X, (D + C) / 2 - 0.2, N + ne, X + 12.2), re)
      const $ = CONTAINER_PAINT_COLORS[Math.floor(s() * CONTAINER_PAINT_COLORS.length)]
      addWindowedGeo(boxGeo((D + C) / 2 + 0.2, N, X, C - 1, N + ne - 2.6 * Math.floor(s() * 2), X + 12.2), $)
    }
    lamps.add(octahedronGeo((D + C) / 2, N + 26, F, 0.4), [5, 4.6, 3.8], 0)
  }
  buildPortBlock(34, 62, 140, 345, 11, [0.1, 0.13, 0.2], 0.78)
  buildPortBlock(34, 58, -360, -205, 10, [0.2, 0.08, 0.07], 0.2)
  buildPortBlock(470, 500, -190, -40, 9, [0.12, 0.14, 0.17], 0.8)
  buildPortBlock(600, 626, 160, 300, 9, [0.16, 0.12, 0.1], 0.2)

  for (let D = 340; D > -66; D -= 12.5) {
    const C = 398 + Math.sin(D * 0.013) * 14 + (s() - 0.5) * 3
    const G = boxGeo(-6 - s() * 2, -1.6, -7, 6 + s() * 2, 2.2 + s() * 1.2, 7)
    rotateYGeo(G, (s() - 0.5) * 0.5)
    translateGeo(G, C, 0, D)
    addWindowedGeo(G, [0.2, 0.21, 0.22])
  }

  {
    addWindowedGeo(cylGeo(5, 6, 3.6, 'y', 399, 0.2, -72, 10), [0.3, 0.3, 0.3])
    addWindowedGeo(cylGeo(1.7, 2.3, 6, 'y', 399, 5, -72, 10), [0.85, 0.85, 0.82])
    addWindowedGeo(cylGeo(1.5, 1.7, 4, 'y', 399, 10, -72, 10), [0.62, 0.14, 0.1])
    addWindowedGeo(cylGeo(1.3, 1.5, 4, 'y', 399, 14, -72, 10), [0.85, 0.85, 0.82])
    addWindowedGeo(cylGeo(2, 2, 0.3, 'y', 399, 16.1, -72, 10), [0.3, 0.3, 0.32])
    addWindowedGeo(cylGeo(0.2, 1.3, 1.2, 'y', 399, 18.9, -72, 8), [0.25, 0.25, 0.27])
    for (let G = 0; G < 6; G++) {
      const j = (G / 6) * 6.283
      addWindowedGeo(
        boxGeo(
          399 + Math.cos(j) * 1.1 - 0.06,
          16.2,
          -72 + Math.sin(j) * 1.1 - 0.06,
          399 + Math.cos(j) * 1.1 + 0.06,
          18.3,
          -72 + Math.sin(j) * 1.1 + 0.06
        ),
        [0.25, 0.25, 0.27]
      )
    }
    lamps.add(octahedronGeo(399, 17.25, -72, 0.85), [16, 15, 11], 6, 0, 0.09)
  }

  const U = 300
  addWindowedGeo(boxGeo(U - 330, -1.6, -520, U + 330, 2.2, -430), [0.16, 0.17, 0.18])
  for (const [D, C, G, j] of [
    [-150, -452, 17, 15],
    [-112, -458, 17, 15],
    [-76, -450, 13, 18],
    [20, -455, 20, 14],
    [64, -462, 20, 14],
    [104, -452, 14, 19],
    [136, -462, 14, 19],
    [210, -456, 22, 12],
  ] as Array<[number, number, number, number]>) {
    addWindowedGeo(cylGeo(G, G, j, 'y', U + D, 2.2 + j / 2, C, 14), [0.62, 0.63, 0.62])
    addWindowedGeo(cylGeo(G * 0.2, G, j * 0.12, 'y', U + D, 2.2 + j * 1.06, C, 14), [0.52, 0.53, 0.53])
  }
  for (const [D, C, G, j] of [
    [-32, -470, 96, 3.2],
    [168, -475, 70, 2.6],
  ] as Array<[number, number, number, number]>) {
    addWindowedGeo(cylGeo(j * 0.62, j, G, 'y', U + D, 2.2 + G / 2, C, 10), [0.5, 0.5, 0.5])
    for (const N of [0.82, 0.94]) {
      addWindowedGeo(cylGeo(j * 0.66, j * 0.7, G * 0.05, 'y', U + D, 2.2 + G * N, C, 10), [0.6, 0.15, 0.1])
    }
    lamps.add(octahedronGeo(U + D, 3.2 + G, C, 0.9), r, 2.2, s(), 0.5)
    lamps.add(octahedronGeo(U + D + j, 2.2 + G * 0.55, C, 0.7), r, 2.2, s(), 0.5)
  }
  for (const [D, C, G, j, N] of [
    [-230, -455, 70, 16, 30],
    [-10, -445, 30, 22, 18],
    [0, -452, 8, 44, 8],
    [-18, -450, 5, 36, 5],
    [270, -450, 60, 12, 30],
    [150, -448, 26, 28, 14],
  ] as Array<[number, number, number, number, number]>) {
    addWindowedGeo(boxGeo(U + D - G / 2, 2.2, C - N / 2, U + D + G / 2, 2.2 + j, C + N / 2), [0.34, 0.36, 0.38])
  }
  for (let D = 0; D < 26; D++) {
    lamps.add(
      octahedronGeo(U - 300 + s() * 600, 6 + s() * 26, -436 + s() * 6, 0.55),
      s() > 0.3 ? o : [3, 3.4, 3.8],
      0
    )
  }

  const batches = t.build({ cast: false, recv: false })
  return { batches, tris: t.tris }
}

/** Per-vertex attribute buffers consumed by `GullMaterial`. */
export interface GullGeometry {
  vertices: Float32Array
  normals: Float32Array
  uv: Float32Array
  vertexColors: Float32Array
}

/**
 * Build the animated gull flock geometry — original minified builder.
 *
 * @param count - Number of birds
 */
export function buildGulls(count = 12): GullGeometry {
  const random = createRandom(5521)
  const positions: number[] = []
  const params: number[] = []
  const flaps: number[] = []
  for (let u = 0; u < count; u++) {
    const center =
      u % 3 === 0
        ? [54 + random() * 30, 9 + random() * 14, -4 + random() * 56]
        : [16 + random() * 26, 33 + random() * 12, -14 + random() * 28]
    const orbitRadius = 9 + random() * 16
    const orbitSpeed = (0.16 + random() * 0.16) * (random() > 0.5 ? 1 : -1)
    const phase = random() * 6.283
    const flapRate = 5 + random() * 3
    const wingVerts = [
      [0.15, 0, 0, 0],
      [-0.13, 0, 0, 0],
      [-0.24, 0, 0.8, 1],
      [0.15, 0, 0, 0],
      [-0.24, 0, -0.8, 1],
      [-0.13, 0, 0, 0],
    ]
    for (const wingVertex of wingVerts) {
      positions.push(wingVertex[0], wingVertex[1] - 60, wingVertex[2])
      params.push(center[0], center[1], center[2], orbitRadius)
      flaps.push(orbitSpeed, phase, flapRate, wingVertex[3])
    }
  }
  const countVerts = positions.length / 3
  const vertices = new Float32Array(positions)
  const normals = new Float32Array(countVerts * 3)
  const uvArr = new Float32Array(countVerts * 2)
  const vertexColors = new Float32Array(countVerts * 3)
  for (let i = 0; i < countVerts; i++) {
    normals[i * 3] = params[i * 4]
    normals[i * 3 + 1] = params[i * 4 + 1]
    normals[i * 3 + 2] = params[i * 4 + 2]
    uvArr[i * 2] = params[i * 4 + 3]
    uvArr[i * 2 + 1] = flaps[i * 4]
    vertexColors[i * 3] = flaps[i * 4 + 1]
    vertexColors[i * 3 + 1] = flaps[i * 4 + 2]
    vertexColors[i * 3 + 2] = flaps[i * 4 + 3]
  }
  return { vertices, normals, uv: uvArr, vertexColors }
}
