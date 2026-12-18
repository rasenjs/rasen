/**
 * The level builder — the original's `ob(context)` factory from
 * `src/world/level/buildings.js`.
 *
 * The original mutates a three.js scene graph; this port accumulates geometry
 * per material and merges it into flat triangle lists that `<Surface>` draws.
 * Collision boxes, placed props and metal walkway rectangles are collected as
 * plain data for the physics/player modules.
 */

import {
  beveledBoxGeometry,
  boxGeometry,
  cylinderGeometry,
} from '../tools/geometry.ts'
import {
  decal,
  getEmissive,
  label,
  mergeSurfaceGeometries,
  type DecalTexture,
  type LabelOptions,
  type MaterialSpec,
  type SurfaceGeometry,
} from '../materials/index.ts'
import { createRandom, type Random } from '../tools/random.ts'
import {
  eulerMatrix,
  placeGeometry,
  quadGeometry,
  rodGeometry,
  scaleGeometry,
  tubeGeometry,
  type Vec3,
} from './geometry.ts'
import { buildProp, type PropDecal, type PropOptions } from './props/index.ts'

/** Catalog material name or an inline material spec. */
export type MaterialKey = string | MaterialSpec

/** Axis-aligned collision box registered with the level. */
export interface CollisionBox {
  min: [number, number, number]
  max: [number, number, number]
  surface: string
  noNav?: boolean
  playerOnly?: boolean
  bulletOnly?: boolean
}

/** A prop placed in the world (name and transform). */
export interface PlacedProp {
  name: string
  x: number
  y: number
  z: number
  yaw: number
}

/** One merged geometry bucket for a material. */
export interface LevelPart {
  material: MaterialKey
  geometry: SurfaceGeometry
}

/** A decal or label quad placed in world space, ready for `<Decal>`. */
export interface DecalPlacement {
  texture: DecalTexture
  width: number
  height: number
  x: number
  y: number
  z: number
  rotationX: number
  rotationY: number
  rotationZ: number
}

/** Extra flags when placing a prop. */
export interface PlaceExtra {
  noCol?: boolean
  dynamic?: boolean
  scale?: Vec3
}

/** Options for `LevelBuilder.box` / `slab`. */
export interface BoxOptions {
  bevel?: number
  r?: Vec3
  cast?: boolean
  recv?: boolean
}

/** Options for `LevelBuilder.cyl`. */
export interface CylOptions {
  rTop?: number
  seg?: number
  open?: boolean
  axis?: 'x' | 'y' | 'z'
  r?: Vec3
  cast?: boolean
  recv?: boolean
}

/** Options for `LevelBuilder.ibeam`. */
export interface IBeamOptions {
  depth?: number
  width?: number
  tf?: number
  tw?: number
  depthAxis?: 'x' | 'y' | 'z'
  r?: Vec3
}

/** Container entry inside a stack. */
export interface StackItem {
  kind: string
  color: string
  extra?: {
    dx?: number
    dz?: number
    flip?: boolean
    reefer?: boolean
    doors?: number
    wear?: number
  }
}

/** Compact stack entry: kind, colour, optional extra options. */
export type StackEntry = [string, string, StackItem['extra']?]

const NO_COLLIDER_PROPS = new Set(['traffic_cone', 'jerry_can'])

const CONTAINER_NAMES: Record<string, string> = {
  '20': 'container20',
  '40': 'container40',
  hc: 'container40hc',
}
const CONTAINER_HEIGHTS: Record<string, number> = {
  container20: 2.59,
  container40: 2.59,
  container40hc: 2.9,
}
const CONTAINER_LENGTHS: Record<string, number> = {
  container20: 6.06,
  container40: 12.19,
  container40hc: 12.19,
}

/** Column-major 4x4 matrix product `a * b`. */
function multiplyMat4(a: number[], b: number[]): number[] {
  const out = new Array<number>(16)
  for (let col = 0; col < 4; col++) {
    for (let row = 0; row < 4; row++) {
      let sum = 0
      for (let k = 0; k < 4; k++) sum += a[k * 4 + row] * b[col * 4 + k]
      out[col * 4 + row] = sum
    }
  }
  return out
}

/** Decompose a pure rotation matrix into XYZ Euler angles. */
function decomposeEuler(m: number[]): { rx: number; ry: number; rz: number } {
  const m11 = m[0]
  const m12 = m[4]
  const m13 = m[8]
  const m22 = m[5]
  const m23 = m[9]
  const m32 = m[6]
  const m33 = m[10]
  const ry = Math.asin(Math.max(-1, Math.min(1, m13)))
  let rx: number
  let rz: number
  if (Math.abs(m13) < 0.9999999) {
    rx = Math.atan2(-m23, m33)
    rz = Math.atan2(-m12, m11)
  } else {
    rx = Math.atan2(m32, m22)
    rz = 0
  }
  return { rx, ry, rz }
}

/**
 * Accumulates level geometry per material and records collision/data.
 * Original `ob(context)` builder.
 */
export class LevelBuilder {
  readonly rng: Random
  readonly rnd: (min: number, max: number) => number
  readonly placed: PlacedProp[] = []
  readonly decals: DecalPlacement[] = []
  readonly collisionBoxes: CollisionBox[] = []
  readonly metalRects: Array<[number, number, number, number]> = []
  readonly updaters: Array<(dt: number) => void> = []
  private buckets = new Map<string, { material: MaterialKey; geos: SurfaceGeometry[] }>()

  constructor(seed = 4207) {
    this.rng = createRandom(seed).fork()
    this.rnd = (min, max) => min + (max - min) * this.rng()
  }

  /** Resolve a catalog material name — original `M`. */
  materialName(name: string): string {
    return name
  }

  /** Resolve an interior material variant — original `MI`. */
  interiorMaterialName(name: string): string {
    return name
  }

  /** A self-lit material (the original's `mats.emissive`). */
  emissive(color: number, intensity: number): MaterialSpec {
    return getEmissive(color, intensity)
  }

  private push(material: MaterialKey, geo: SurfaceGeometry): void {
    const key = typeof material === 'string' ? material : material.name
    let bucket = this.buckets.get(key)
    if (!bucket) {
      bucket = { material, geos: [] }
      this.buckets.set(key, bucket)
    }
    bucket.geos.push(geo)
  }

  /** Add a geometry with an optional position and XYZ Euler rotation. */
  add(geo: SurfaceGeometry, material: MaterialKey, opts?: { p?: Vec3; r?: Vec3 }): void {
    this.push(material, placeGeometry(geo, opts?.p ?? [0, 0, 0], opts?.r ?? [0, 0, 0]))
  }

  /** A box centred at (x, y, z). */
  box(
    material: MaterialKey,
    w: number,
    h: number,
    d: number,
    x: number,
    y: number,
    z: number,
    opts: BoxOptions = {}
  ): void {
    const geo = opts.bevel ? beveledBoxGeometry(w, h, d, opts.bevel) : boxGeometry(w, h, d)
    this.add(geo, material, { p: [x, y, z], r: opts.r })
  }

  /** An axis-aligned box from min/max corners. */
  slab(
    material: MaterialKey,
    x0: number,
    y0: number,
    z0: number,
    x1: number,
    y1: number,
    z1: number,
    opts: BoxOptions = {}
  ): void {
    this.box(
      material,
      Math.abs(x1 - x0),
      Math.abs(y1 - y0),
      Math.abs(z1 - z0),
      (x0 + x1) / 2,
      (y0 + y1) / 2,
      (z0 + z1) / 2,
      opts
    )
  }

  /** A cylinder centred at (x, y, z). */
  cyl(
    material: MaterialKey,
    radius: number,
    height: number,
    x: number,
    y: number,
    z: number,
    opts: CylOptions = {}
  ): void {
    const geo = cylinderGeometry(opts.rTop ?? radius, radius, height, opts.seg ?? 12, !!opts.open)
    const rot: Vec3 =
      opts.axis === 'x'
        ? [0, 0, Math.PI / 2]
        : opts.axis === 'z'
          ? [Math.PI / 2, 0, 0]
          : (opts.r ?? [0, 0, 0])
    this.add(geo, material, { p: [x, y, z], r: rot })
  }

  /** A Catmull-Rom tube through the given points. */
  tube(
    material: MaterialKey,
    points: readonly Vec3[],
    radius: number,
    opts: { radial?: number; tension?: number } = {}
  ): void {
    this.add(tubeGeometry(points, radius, opts.radial ?? 6, opts.tension ?? 0.5), material)
  }

  /** A cylinder between two points. */
  rod(
    material: MaterialKey,
    a: Vec3,
    b: Vec3,
    radius: number,
    opts: { seg?: number } = {}
  ): void {
    this.add(rodGeometry(a, b, radius, opts.seg ?? 6), material)
  }

  /** An I-beam along `axis`, centred at (x, y, z). */
  ibeam(
    material: MaterialKey,
    axis: 'x' | 'y' | 'z',
    length: number,
    x: number,
    y: number,
    z: number,
    opts: IBeamOptions = {}
  ): void {
    const depth = opts.depth ?? 0.4
    const width = opts.width ?? 0.2
    const tf = opts.tf ?? 0.02
    const tw = opts.tw ?? 0.012
    const depthAxis = opts.depthAxis ?? (axis === 'y' ? 'z' : 'y')
    const third = (['x', 'y', 'z'] as const).find((a) => a !== axis && a !== depthAxis)!
    const rot = opts.r ?? [0, 0, 0]
    const dims = (len: number, dep: number, wid: number): [number, number, number] => {
      const d: Record<string, number> = { x: 0, y: 0, z: 0 }
      d[axis] = len
      d[depthAxis] = dep
      d[third] = wid
      return [d.x, d.y, d.z]
    }
    const offset = (dep: number): [number, number, number] => {
      const d: Record<string, number> = { x: 0, y: 0, z: 0 }
      d[depthAxis] = dep
      return [d.x, d.y, d.z]
    }
    for (const s of [-1, 1]) {
      const [w, h, d] = dims(length, tf, width)
      const [ox, oy, oz] = offset(s * (depth / 2 - tf / 2))
      const local = placeGeometry(boxGeometry(w, h, d), [ox, oy, oz])
      this.add(placeGeometry(local, [x, y, z], rot), material)
    }
    const [w, h, d] = dims(length, depth - 2 * tf, tw)
    this.add(placeGeometry(boxGeometry(w, h, d), [x, y, z], rot), material)
  }

  /** A flat quad facing one of the cardinal directions. */
  quad(
    material: MaterialKey,
    w: number,
    h: number,
    x: number,
    y: number,
    z: number,
    facing: 'z+' | 'z-' | 'x+' | 'x-' | 'y+' = 'z+',
    rot = 0
  ): void {
    let r: Vec3 = [0, 0, 0]
    if (facing === 'z-') r = [0, Math.PI, 0]
    else if (facing === 'x+') r = [0, Math.PI / 2, 0]
    else if (facing === 'x-') r = [0, -Math.PI / 2, 0]
    else if (facing === 'y+') r = [-Math.PI / 2, 0, rot]
    this.add(quadGeometry(w, h), material, { p: [x, y, z], r })
  }

  /**
   * Place a decal quad (the original's `decal(name, size, x, y, z, facing,
   * rot)`). `size` is the quad width; the height follows the texture aspect.
   */
  decal(
    name: string,
    size: number,
    x: number,
    y: number,
    z: number,
    facing = 'z+',
    rot = 0
  ): void {
    const texture = decal(name)
    this.placeDecal(texture, size, size / (texture.aspect || 1), x, y, z, facing, rot)
  }

  /**
   * Place a text label quad (the original's `label(text, size, x, y, z,
   * facing, opts)`). `size` is the quad height; the width follows the label
   * aspect.
   */
  label(
    text: string,
    size: number,
    x: number,
    y: number,
    z: number,
    facing = 'z+',
    opts?: LabelOptions
  ): void {
    const texture = label(text, opts ?? {})
    this.placeDecal(texture, size * (texture.aspect || 4), size, x, y, z, facing, 0)
  }

  private placeDecal(
    texture: DecalTexture,
    width: number,
    height: number,
    x: number,
    y: number,
    z: number,
    facing: string,
    rot: number
  ): void {
    let rotationX = 0
    let rotationY = 0
    let rotationZ = 0
    if (facing === 'z-') rotationY = Math.PI
    else if (facing === 'x+') rotationY = Math.PI / 2
    else if (facing === 'x-') rotationY = -Math.PI / 2
    else if (facing === 'y+') {
      rotationX = -Math.PI / 2
      rotationZ = rot
    }
    this.decals.push({ texture, width, height, x, y, z, rotationX, rotationY, rotationZ })
  }

  /** Add a collision box. */
  col(
    x0: number,
    y0: number,
    z0: number,
    x1: number,
    y1: number,
    z1: number,
    surface = 'concrete',
    opts: Partial<CollisionBox> = {}
  ): void {
    this.collisionBoxes.push({ min: [x0, y0, z0], max: [x1, y1, z1], surface, ...opts })
  }

  private addPropColliders(
    colliders: Array<{ min: [number, number, number]; max: [number, number, number]; surface: string; bulletOnly?: boolean }>,
    x: number,
    y: number,
    z: number,
    yaw: number
  ): void {
    const rotated = Math.abs(Math.sin(2 * yaw)) > 0.2
    const cos = Math.cos(yaw)
    const sin = Math.sin(yaw)
    for (const c of colliders) {
      let pieces = [c]
      if (rotated) {
        const dx = c.max[0] - c.min[0]
        const dz = c.max[2] - c.min[2]
        const axis = dx >= dz ? 0 : 2
        const long = Math.max(dx, dz)
        const short = Math.max(0.25, Math.min(dx, dz))
        const count = Math.min(10, Math.max(1, Math.round(long / short)))
        if (count > 1) {
          pieces = []
          for (let i = 0; i < count; i++) {
            const min = [...c.min] as [number, number, number]
            const max = [...c.max] as [number, number, number]
            min[axis] = c.min[axis] + (long * i) / count
            max[axis] = c.min[axis] + (long * (i + 1)) / count
            pieces.push({ min, max, surface: c.surface, bulletOnly: c.bulletOnly })
          }
        }
      }
      for (const p of pieces) {
        let minX = Infinity
        let minY = Infinity
        let minZ = Infinity
        let maxX = -Infinity
        let maxY = -Infinity
        let maxZ = -Infinity
        for (const cx of [p.min[0], p.max[0]]) {
          for (const cy of [p.min[1], p.max[1]]) {
            for (const cz of [p.min[2], p.max[2]]) {
              const wx = x + cx * cos + cz * sin
              const wy = y + cy
              const wz = z - cx * sin + cz * cos
              if (wx < minX) minX = wx
              if (wx > maxX) maxX = wx
              if (wy < minY) minY = wy
              if (wy > maxY) maxY = wy
              if (wz < minZ) minZ = wz
              if (wz > maxZ) maxZ = wz
            }
          }
        }
        if (maxY - minY < 0.2 && maxY < 0.3) continue
        if (rotated) {
          const sx = (maxX - minX) * 0.07
          const sz = (maxZ - minZ) * 0.07
          minX += sx
          maxX -= sx
          minZ += sz
          maxZ -= sz
        }
        const box: CollisionBox = {
          min: [minX, minY, minZ],
          max: [maxX, maxY, maxZ],
          surface: p.surface || 'metal',
        }
        if (p.bulletOnly) box.bulletOnly = true
        this.collisionBoxes.push(box)
      }
    }
  }

  /** Transform a prop-local decal placement into world space. */
  private placePropDecal(
    placement: PropDecal,
    x: number,
    y: number,
    z: number,
    yaw: number,
    scale?: Vec3
  ): void {
    const sx = scale?.[0] ?? 1
    const sy = scale?.[1] ?? 1
    const sz = scale?.[2] ?? 1
    const lx = placement.x * sx
    const ly = placement.y * sy
    const lz = placement.z * sz
    const cos = Math.cos(yaw)
    const sin = Math.sin(yaw)
    const parent = eulerMatrix(0, yaw, 0)
    const local = eulerMatrix(
      placement.rotationX ?? 0,
      placement.rotationY ?? 0,
      placement.rotationZ ?? 0
    )
    const { rx, ry, rz } = decomposeEuler(multiplyMat4(parent, local))
    this.decals.push({
      texture: placement.texture,
      width: placement.width * (scale ? Math.max(sx, sz) : 1),
      height: placement.height * sy,
      x: x + lx * cos + lz * sin,
      y: y + ly,
      z: z - lx * sin + lz * cos,
      rotationX: rx,
      rotationY: ry,
      rotationZ: rz,
    })
  }

  /** Place a prop by name (the original's `place`). */
  place(
    name: string,
    x: number,
    z: number,
    yaw = 0,
    opts: PropOptions = {},
    y = 0,
    extra: PlaceExtra = {}
  ): PlacedProp {
    const prop = buildProp(name, opts)
    for (const part of prop.parts) {
      let geo = part.geometry
      if (extra.scale) geo = scaleGeometry(geo, extra.scale[0], extra.scale[1], extra.scale[2])
      this.push(part.material, placeGeometry(geo, [x, y, z], [0, yaw, 0]))
    }
    for (const decal of prop.decals ?? []) {
      this.placePropDecal(decal, x, y, z, yaw, extra.scale)
    }
    if (!extra.noCol && !NO_COLLIDER_PROPS.has(name)) {
      this.addPropColliders(prop.colliders, x, y, z, yaw)
    }
    const placed: PlacedProp = { name, x, y, z, yaw }
    this.placed.push(placed)
    return placed
  }

  /** Place a metal staircase and register its walkable rectangle. */
  stairs(x: number, z: number, yaw = 0, y = 0, opts: PropOptions = {}): PlacedProp {
    const prop = this.place('stairs_metal', x, z, yaw, opts, y)
    const alongX = Math.abs(Math.cos(yaw)) > 0.5
    this.metalRects.push(
      alongX ? [x - 1.5, z - 0.5, x + 1.5, z + 0.5] : [x - 0.5, z - 1.5, x + 0.5, z + 1.5]
    )
    return prop
  }

  /** Place a catwalk and register its walkable rectangle. */
  catwalk(
    x: number,
    z: number,
    yaw = 0,
    y = 0,
    opts: PropOptions = {},
    rails: [boolean, boolean] = [true, true]
  ): PlacedProp {
    const railMode = rails[0] && rails[1] ? 'both' : rails[0] ? 'left' : rails[1] ? 'right' : 'none'
    const prop = this.place('catwalk', x, z, yaw, { ...opts, rails: railMode }, y)
    const alongX = Math.abs(Math.cos(yaw)) > 0.5
    const fx = alongX ? 1.5 : 0.6
    const fz = alongX ? 0.6 : 1.5
    this.metalRects.push([x - fx, z - fz, x + fx, z + fz])
    return prop
  }

  /** Stack containers at (x, z). */
  stack(
    x: number,
    z: number,
    items: StackEntry[],
    yaw = 0,
    jitter = 1
  ): { top: number; objs: PlacedProp[] } {
    let level = 0
    const objs: PlacedProp[] = []
    for (let k = 0; k < items.length; k++) {
      const [kind, color, extra = {}] = items[k]
      const name = CONTAINER_NAMES[kind]
      const dx = (extra.dx || 0) + (k ? this.rnd(-0.05, 0.05) * jitter : 0)
      const dz = (extra.dz || 0) + (k ? this.rnd(-0.04, 0.04) * jitter : 0)
      const yawOffset =
        yaw + this.rnd(-1, 1) * 0.022 * jitter * (k ? 0.6 : 1) + (extra.flip ? Math.PI : 0)
      const obj = this.place(
        name,
        x + dx,
        z + dz,
        yawOffset,
        {
          color,
          seed: Math.floor(this.rnd(1, 99999)),
          wear: extra.wear ?? this.rnd(0.2, 0.85),
          doors: extra.doors || 0,
        },
        level
      )
      const len = CONTAINER_LENGTHS[name]
      const h = CONTAINER_HEIGHTS[name]
      const alongX = Math.abs(Math.cos(yaw)) > 0.5
      const halfX = (alongX ? len : 2.44) / 2
      const halfZ = (alongX ? 2.44 : len) / 2
      this.metalRects.push([x + dx - halfX, z + dz - halfZ, x + dx + halfX, z + dz + halfZ])
      if (extra.reefer) {
        const L = -(len / 2 + 0.2)
        const cos = Math.cos(yawOffset)
        const sin = Math.sin(yawOffset)
        this.place('reefer_unit', x + dx + L * cos, z + dz - L * sin, yawOffset, { seed: k + 3 }, level + 0.14)
      }
      objs.push(obj)
      level += h
    }
    return { top: level, objs }
  }

  /** Whether (x, z) lies on a metal walkway / container top. */
  isMetal(x: number, z: number): boolean {
    for (const r of this.metalRects) {
      if (x >= r[0] && x <= r[2] && z >= r[1] && z <= r[3]) return true
    }
    return false
  }

  /** Merge every material bucket into one geometry per material. */
  parts(): LevelPart[] {
    const out: LevelPart[] = []
    for (const bucket of this.buckets.values()) {
      out.push({ material: bucket.material, geometry: mergeSurfaceGeometries(bucket.geos) })
    }
    return out
  }
}
