/**
 * Unit geometries + a static-geometry baker.
 *
 * The original game builds its scenery from four three.js primitives
 * (BoxGeometry, DodecahedronGeometry, ConeGeometry, CylinderGeometry) and
 * batches the static parts into InstancedMeshes. Rasen's batch renderer
 * already merges submissions into one draw, so the equivalent here is to bake
 * a whole track chunk into ONE mesh: positions + flat normals + per-vertex
 * colours. Dynamic parts (the courier, crates, fire) use the same unit
 * geometries through the reactive `<mesh>` component.
 */

import { Mat4x4f } from '@rasenjs/math'
import { srgbToLinear, type MeshGeometry } from '@rasenjs/gfx'

export interface UnitGeometry {
  vertices: Float32Array
  normals: Float32Array
  /** Per-vertex UV in UNIT space (0..1 across each face). */
  uv: Float32Array
}

type Vec3 = [number, number, number]

interface Face {
  points: Vec3[]
  normal: Vec3
}

function normalize(v: Vec3): Vec3 {
  const len = Math.hypot(v[0], v[1], v[2]) || 1
  return [v[0] / len, v[1] / len, v[2] / len]
}

function cross(a: Vec3, b: Vec3): Vec3 {
  return [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]]
}

function sub(a: Vec3, b: Vec3): Vec3 {
  return [a[0] - b[0], a[1] - b[1], a[2] - b[2]]
}

/**
 * Triangulate a face list into a non-indexed vertex/normal/uv triple.
 *
 * The UV is expressed in the face's own 2D basis, normalised to 0..1 across
 * the face. `MeshBuilder` scales it by the part's world size, so a texture
 * tiles at a fixed world scale no matter how the primitive is stretched.
 */
function buildFaces(faces: Face[]): UnitGeometry {
  const verts: number[] = []
  const norms: number[] = []
  const uvs: number[] = []
  for (const face of faces) {
    const p0 = face.points[0]
    const u = normalize(sub(face.points[1], p0))
    const v = cross(face.normal, u)
    const project = (p: Vec3): [number, number] => {
      const d = sub(p, p0)
      return [d[0] * u[0] + d[1] * u[1] + d[2] * u[2], d[0] * v[0] + d[1] * v[1] + d[2] * v[2]]
    }
    for (let i = 1; i < face.points.length - 1; i++) {
      for (const p of [face.points[0], face.points[i], face.points[i + 1]]) {
        verts.push(p[0], p[1], p[2])
        norms.push(face.normal[0], face.normal[1], face.normal[2])
        const [tu, tv] = project(p)
        uvs.push(tu, tv)
      }
    }
  }
  return {
    vertices: new Float32Array(verts),
    normals: new Float32Array(norms),
    uv: new Float32Array(uvs),
  }
}

/** 1×1×1 box centred on the origin, flat-shaded. */
function createBox(): UnitGeometry {
  const h = 0.5
  const corners: Vec3[] = [
    [-h, -h, -h], [h, -h, -h], [h, h, -h], [-h, h, -h],
    [-h, -h, h], [h, -h, h], [h, h, h], [-h, h, h],
  ]
  const quads: Array<[number, number, number, number]> = [
    [4, 5, 6, 7], // +Z
    [1, 0, 3, 2], // -Z
    [5, 1, 2, 6], // +X
    [0, 4, 7, 3], // -X
    [3, 7, 6, 2], // +Y
    [0, 1, 5, 4], // -Y
  ]
  const faces: Face[] = quads.map(([a, b, c, d]) => {
    const points = [corners[a], corners[b], corners[c], corners[d]]
    const normal = normalize(cross(sub(points[1], points[0]), sub(points[2], points[0])))
    return { points, normal }
  })
  return buildFaces(faces)
}

/**
 * Icosahedron of radius 1, midpoint-subdivided `subdivisions` times.
 *
 * The original ships a 20-face dodecahedron, which is why its rocks read as
 * chunky crystals. One subdivision (80 faces) keeps the faceted look while the
 * silhouette stops being a handful of straight edges — the difference between
 * "low poly" and "unfinished".
 */
function createRock(subdivisions = 1): UnitGeometry {
  const t = (1 + Math.sqrt(5)) / 2
  const raw: Vec3[] = [
    [-1, t, 0], [1, t, 0], [-1, -t, 0], [1, -t, 0],
    [0, -1, t], [0, 1, t], [0, -1, -t], [0, 1, -t],
    [t, 0, -1], [t, 0, 1], [-t, 0, -1], [-t, 0, 1],
  ]
  const points = raw.map((v) => normalize(v))
  let indices: Array<[number, number, number]> = [
    [0, 11, 5], [0, 5, 1], [0, 1, 7], [0, 7, 10], [0, 10, 11],
    [1, 5, 9], [5, 11, 4], [11, 10, 2], [10, 7, 6], [7, 1, 8],
    [3, 9, 4], [3, 4, 2], [3, 2, 6], [3, 6, 8], [3, 8, 9],
    [4, 9, 5], [2, 4, 11], [6, 2, 10], [8, 6, 7], [9, 8, 1],
  ]

  for (let pass = 0; pass < subdivisions; pass++) {
    const shared = new Map<string, number>()
    const midpoint = (a: number, b: number): number => {
      const key = a < b ? `${a}:${b}` : `${b}:${a}`
      const found = shared.get(key)
      if (found !== undefined) return found
      const pa = points[a]
      const pb = points[b]
      points.push(normalize([(pa[0] + pb[0]) / 2, (pa[1] + pb[1]) / 2, (pa[2] + pb[2]) / 2]))
      const index = points.length - 1
      shared.set(key, index)
      return index
    }
    const next: Array<[number, number, number]> = []
    for (const [a, b, c] of indices) {
      const ab = midpoint(a, b)
      const bc = midpoint(b, c)
      const ca = midpoint(c, a)
      next.push([a, ab, ca], [b, bc, ab], [c, ca, bc], [ab, bc, ca])
    }
    indices = next
  }

  const faces: Face[] = indices.map(([a, b, c]) => {
    const p = [points[a], points[b], points[c]]
    return { points: p, normal: normalize(cross(sub(p[1], p[0]), sub(p[2], p[0]))) }
  })
  return buildFaces(faces)
}

/** Cone of radius 1 and height 1, centred on the origin. */
function createCone(segments = 16): UnitGeometry {
  const faces: Face[] = []
  const apex: Vec3 = [0, 0.5, 0]
  const base: Vec3[] = []
  for (let i = 0; i < segments; i++) {
    const a = (i / segments) * Math.PI * 2
    base.push([Math.cos(a), -0.5, Math.sin(a)])
  }
  for (let i = 0; i < segments; i++) {
    const p0 = base[i]
    const p1 = base[(i + 1) % segments]
    faces.push({ points: [apex, p0, p1], normal: normalize(cross(sub(p0, apex), sub(p1, apex))) })
    faces.push({ points: [[0, -0.5, 0], p1, p0], normal: [0, -1, 0] })
  }
  return buildFaces(faces)
}

/** Cylinder of radius 1 and height 1, centred on the origin. */
function createRod(segments = 20): UnitGeometry {
  const faces: Face[] = []
  const top: Vec3[] = []
  const bottom: Vec3[] = []
  for (let i = 0; i < segments; i++) {
    const a = (i / segments) * Math.PI * 2
    top.push([Math.cos(a), 0.5, Math.sin(a)])
    bottom.push([Math.cos(a), -0.5, Math.sin(a)])
  }
  for (let i = 0; i < segments; i++) {
    const j = (i + 1) % segments
    const normal = normalize([top[i][0] + top[j][0], 0, top[i][2] + top[j][2]])
    faces.push({ points: [top[i], bottom[i], bottom[j], top[j]], normal })
    faces.push({ points: [[0, 0.5, 0], top[j], top[i]], normal: [0, 1, 0] })
    faces.push({ points: [[0, -0.5, 0], bottom[i], bottom[j]], normal: [0, -1, 0] })
  }
  return buildFaces(faces)
}

/**
 * Octahedron of radius 1 — 8 faces, 24 vertices.
 *
 * The embers are 6 cm flakes seen from metres away; a subdivided icosahedron
 * (240 vertices) is 10x the geometry for a silhouette nobody can resolve. This
 * is the cheapest shape that still reads as a faceted flake when it tumbles.
 */
function createFlake(): UnitGeometry {
  const p: Vec3[] = [
    [1, 0, 0], [-1, 0, 0],
    [0, 1, 0], [0, -1, 0],
    [0, 0, 1], [0, 0, -1],
  ]
  const tris: Array<[number, number, number]> = [
    [0, 2, 4], [4, 2, 1], [1, 2, 5], [5, 2, 0],
    [0, 4, 3], [4, 1, 3], [1, 5, 3], [5, 0, 3],
  ]
  const faces: Face[] = tris.map(([a, b, c]) => {
    const pts = [p[a], p[b], p[c]]
    return { points: pts, normal: normalize(cross(sub(pts[1], pts[0]), sub(pts[2], pts[0]))) }
  })
  return buildFaces(faces)
}

export const unitBox = createBox()
export const unitRock = createRock()
export const unitFlake = createFlake()
export const unitCone = createCone()
export const unitRod = createRod()

/** Unit disc in the XZ plane (radius 1, +Y normal) — the ground shadow. */
function createDisc(segments = 24): UnitGeometry {
  const verts: number[] = []
  const norms: number[] = []
  for (let i = 0; i < segments; i++) {
    const a0 = (i / segments) * Math.PI * 2
    const a1 = ((i + 1) / segments) * Math.PI * 2
    const p0: Vec3 = [Math.cos(a0), 0, Math.sin(a0)]
    const p1: Vec3 = [Math.cos(a1), 0, Math.sin(a1)]
    for (const p of [[0, 0, 0] as Vec3, p0, p1]) {
      verts.push(p[0], p[1], p[2])
      norms.push(0, 1, 0)
    }
  }
  return {
    vertices: new Float32Array(verts),
    normals: new Float32Array(norms),
    uv: new Float32Array(verts.length / 3 * 2),
  }
}

export const unitDisc = createDisc()

/** T · Rx · Ry · Rz · S — the same order the batch renderer composes. */
export function partMatrix(
  x: number,
  y: number,
  z: number,
  w: number,
  h: number,
  d: number,
  rx = 0,
  ry = 0,
  rz = 0,
): Mat4x4f {
  return Mat4x4f.translate(x, y, z)
    .multiply(Mat4x4f.rotateX(rx))
    .multiply(Mat4x4f.rotateY(ry))
    .multiply(Mat4x4f.rotateZ(rz))
    .multiply(Mat4x4f.scale(w, h, d))
}

/** World units per texture repeat. */
const UV_TILE = 2

/**
 * Accumulates transformed unit geometry into one baked mesh.
 *
 * UVs are scaled by the part's world size along the two axes tangent to each
 * face, so a 7-unit plank and a 0.2-unit post show the same grain density.
 */
export class MeshBuilder {
  private positions: number[] = []
  private normals: number[] = []
  private colors: number[] = []
  private uvs: number[] = []

  add(geo: UnitGeometry, matrix: Mat4x4f, color: Vec3): void {
    const m = matrix.source
    const v = geo.vertices
    const n = geo.normals
    const t = geo.uv
    // Column lengths = the part's world size on each axis.
    const sx = Math.hypot(m[0], m[1], m[2])
    const sy = Math.hypot(m[4], m[5], m[6])
    const sz = Math.hypot(m[8], m[9], m[10])
    for (let i = 0; i < v.length; i += 3) {
      const x = v[i]
      const y = v[i + 1]
      const z = v[i + 2]
      this.positions.push(
        m[0] * x + m[4] * y + m[8] * z + m[12],
        m[1] * x + m[5] * y + m[9] * z + m[13],
        m[2] * x + m[6] * y + m[10] * z + m[14],
      )
      const nx = n[i]
      const ny = n[i + 1]
      const nz = n[i + 2]
      const tx = m[0] * nx + m[4] * ny + m[8] * nz
      const ty = m[1] * nx + m[5] * ny + m[9] * nz
      const tz = m[2] * nx + m[6] * ny + m[10] * nz
      const len = Math.hypot(tx, ty, tz) || 1
      this.normals.push(tx / len, ty / len, tz / len)
      this.colors.push(color[0], color[1], color[2])

      // The face's tangent axes follow its dominant normal axis.
      const ax = Math.abs(nx)
      const ay = Math.abs(ny)
      const az = Math.abs(nz)
      let su: number
      let sv: number
      if (ax >= ay && ax >= az) {
        su = sz
        sv = sy
      } else if (ay >= az) {
        su = sx
        sv = sz
      } else {
        su = sx
        sv = sy
      }
      this.uvs.push((t[i / 3 * 2] * su) / UV_TILE, (t[i / 3 * 2 + 1] * sv) / UV_TILE)
    }
  }

  get empty(): boolean {
    return this.positions.length === 0
  }

  build(): MeshGeometry & { vertexColors: Float32Array } {
    return {
      vertices: new Float32Array(this.positions),
      normals: new Float32Array(this.normals),
      uv: new Float32Array(this.uvs),
      vertexColors: new Float32Array(this.colors),
    }
  }
}

/**
 * sRGB hex → LINEAR RGB triple (0..1).
 *
 * The scene renders with `colorSpace: 'srgb'`, so every colour the renderer
 * receives must already be linear — that is what makes the output match a
 * three.js pipeline instead of washing out.
 */
export function rgb(hex: number): Vec3 {
  return srgbToLinear(hex)
}

/** sRGB hex → linear `#rrggbb` string, for the `fill` prop. */
export function linear(hex: number): string {
  const [r, g, b] = srgbToLinear(hex)
  const to = (v: number) => Math.round(v * 255).toString(16).padStart(2, '0')
  return `#${to(r)}${to(g)}${to(b)}`
}
