/**
 * `?show=render` — the renderer showcase (the original's `showcaseRenderer`).
 *
 * 14 PBR spheres sweeping roughness (0.06 → 0.96) and metalness (0 / 1),
 * 4 beveled boxes with catalog materials, 6 wood pallets, a segmented
 * concrete_dirty wall, a steel_dark frame, 2 emissive meshes and the concrete
 * ground plane the original runtime adds for every showcase.
 *
 * The post chain is installed by `<Post>`: it renders the scene into an HDR
 * target and runs the original's AO / volumetric / bloom / AgX-ACES / grade /
 * FXAA pipeline. `update()` drives the gameplay grade parameters from the
 * camera height, exactly like the original.
 */

import { com, type Mountable } from '@rasenjs/core'
import { srgbToLinear, type BitmapSource, type GfxNode } from '@rasenjs/gfx'
import type { ShowcaseModule } from './types'
import { Surface } from '../materials/index.ts'
import { beveledBoxGeometry, boxGeometry, type MeshGeometry } from '../tools/geometry.ts'
import { getEmissive, getMaterial, type MaterialSpec, type SurfaceSet } from '../materials/index.ts'
import { Post } from '../post/component.tsx'
import { postParams } from '../post/index.ts'

// --- geometry ---------------------------------------------------------------

/** UV sphere matching three.js `SphereGeometry` (positions, normals, 0..1 UVs). */
function sphereGeometry(radius: number, widthSegments: number, heightSegments: number): MeshGeometry {
  const positions: number[] = []
  const normals: number[] = []
  const uvs: number[] = []
  const indices: number[] = []
  for (let iy = 0; iy <= heightSegments; iy++) {
    const v = iy / heightSegments
    const theta = v * Math.PI
    for (let ix = 0; ix <= widthSegments; ix++) {
      const u = ix / widthSegments
      const phi = u * Math.PI * 2
      const x = -radius * Math.cos(phi) * Math.sin(theta)
      const y = radius * Math.cos(theta)
      const z = radius * Math.sin(phi) * Math.sin(theta)
      positions.push(x, y, z)
      const len = Math.hypot(x, y, z) || 1
      normals.push(x / len, y / len, z / len)
      uvs.push(u, 1 - v)
    }
  }
  const index = (iy: number, ix: number): number => iy * (widthSegments + 1) + ix
  for (let iy = 0; iy < heightSegments; iy++) {
    for (let ix = 0; ix < widthSegments; ix++) {
      const a = index(iy, ix + 1)
      const b = index(iy, ix)
      const c = index(iy + 1, ix)
      const d = index(iy + 1, ix + 1)
      if (iy !== 0) indices.push(a, b, d)
      if (iy !== heightSegments - 1) indices.push(b, c, d)
    }
  }
  return {
    vertices: new Float32Array(positions),
    normals: new Float32Array(normals),
    uv: new Float32Array(uvs),
    indices,
  }
}

const SPHERE = sphereGeometry(0.42, 48, 24)
const SMALL_SPHERE = sphereGeometry(0.06, 12, 8)

/**
 * The original runtime's showcase ground is `new PlaneGeometry(80, 80)
 * .rotateX(-Math.PI / 2)` — its UVs are 0..1 (not world-space), so the
 * concrete texture is stretched across the whole plane. `planeGeometry` in
 * `geometry.ts` emits world-space UVs (metres), which tiles the texture every
 * 3 m and does not match the original.
 */
function groundGeometry(width: number, depth: number): MeshGeometry {
  const hw = width / 2
  const hd = depth / 2
  return {
    vertices: new Float32Array([-hw, 0, hd, hw, 0, hd, hw, 0, -hd, -hw, 0, -hd]),
    normals: new Float32Array([0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0]),
    uv: new Float32Array([0, 0, 1, 0, 1, 1, 0, 1]),
    indices: [0, 1, 2, 0, 2, 3],
  }
}

const GROUND = groundGeometry(80, 80)

// --- plain PBR material (the original's untextured MeshStandardMaterial) ----

const WHITE: BitmapSource = { width: 1, height: 1, bytes: new Uint8Array([255, 255, 255, 255]) }
const FLAT_NORMAL: BitmapSource = { width: 1, height: 1, bytes: new Uint8Array([128, 128, 255, 255]) }
const PLAIN_SET: SurfaceSet = {
  key: 'plain',
  albedo: WHITE,
  orm: WHITE,
  normal: FLAT_NORMAL,
  tile: [1, 1],
  size: 1,
}

function plainMaterial(color: number, roughness: number, metalness: number): MaterialSpec {
  return {
    name: `plain|${color}|${roughness}|${metalness}`,
    def: getMaterial('concrete').def,
    set: PLAIN_SET,
    tint: srgbToLinear(color),
    tintMode: 0,
    roughness,
    metalness,
    normalScale: 0,
    wetP: [0, 0, 0, 0],
    macro: [0, 0, 0, 0],
    tile: [1, 1],
    fx: 0,
    alphaCut: 0,
    transparent: false,
    doubleSide: false,
    emissive: [0, 0, 0],
  }
}

// --- scene description (the original's showcaseRenderer) --------------------

interface SphereItem {
  material: MaterialSpec
  x: number
  y: number
  z: number
}

let cachedSpheres: SphereItem[] | null = null
function getSpheres(): SphereItem[] {
  if (cachedSpheres) return cachedSpheres
  const spheres: SphereItem[] = []
  for (let row = 0; row < 2; row++) {
    for (let col = 0; col < 7; col++) {
      spheres.push({
        material: plainMaterial(row ? 12170408 : 8006172, 0.06 + col * 0.15, row ? 1 : 0),
        x: -3.6 + col * 1.2,
        y: 0.42 + row * 1.05,
        z: row * -1.1,
      })
    }
  }
  cachedSpheres = spheres
  return spheres
}

interface BoxItem {
  material: string
  geometry: MeshGeometry
  x: number
  z: number
  rotationY: number
}

const BOXES: BoxItem[] = (
  [
    ['paint_orange', -5.2, 1.4, 1.3, 1.2, 2.2],
    ['steel_worn', 4.6, 1, 0.9, 1, 1.6],
    ['paint_teal', 5.6, 0.6, 2.4, 0.9, 3.6],
    ['concrete', -2.2, 0.5, 0.5, 2.6, 3.2],
  ] as const
).map(([material, x, width, height, depth, z]) => ({
  material,
  geometry: beveledBoxGeometry(width, height, depth, 0.03, 'bottom'),
  x,
  z,
  rotationY: x * 0.2,
}))

const PALLET_GEOMETRY = beveledBoxGeometry(0.5, 0.5, 0.5, 0.02, 'bottom')

interface PalletItem {
  x: number
  y: number
  z: number
  rotationY: number
}

const PALLETS: PalletItem[] = []
for (let i = 0; i < 5; i++) {
  PALLETS.push({ x: 0.5 + i * 0.52, y: 0, z: 3.4 + (i % 2) * 0.04, rotationY: 0 })
}
PALLETS.push({ x: 1.3, y: 0.5, z: 3.42, rotationY: 0.3 })

interface WallItem {
  geometry: MeshGeometry
  x: number
  y: number
  z: number
}

const WALL: WallItem[] = []
for (const [from, to] of [
  [-14, -5.2],
  [-4.7, -1.6],
  [-1.1, 1.9],
  [2.4, 5.6],
  [6.3, 14],
] as const) {
  WALL.push({
    geometry: boxGeometry(0.4, 7.5, to - from, 'bottom'),
    x: 9,
    y: 0,
    z: (from + to) / 2,
  })
}
WALL.push({ geometry: boxGeometry(0.4, 1.2, 28, 'bottom'), x: 9, y: 7.5, z: 0 })

const FRAME: WallItem[] = (
  [
    [-12, 0, -9, 6, 4, 0.3],
    [-12, 0, -3, 6, 4, 0.3],
    [-15, 0, -6, 0.3, 4, 6.3],
    [-12, 4, -6, 6.6, 0.3, 6.6],
  ] as const
).map(([x, y, z, width, height, depth]) => ({
  geometry: boxGeometry(width, height, depth, 'bottom'),
  x,
  y,
  z,
}))

const EMISSIVE_BAR = getEmissive(16756832, 14)
const EMISSIVE_BULB = getEmissive(16726560, 30)
const EMISSIVE_BAR_GEOMETRY = boxGeometry(2.4, 0.06, 0.06)

// --- camera / update --------------------------------------------------------

const CAM: readonly [number, number, number] = [-8.5, 1.7, 4.2]
const TARGET: readonly [number, number, number] = [3, 1.5, 0.4]

/** The camera height the original's `update()` reads (honours `?cam=`). */
function currentCameraY(): number {
  const g = (globalThis as {
    __G?: { scene?: { cameraOverride?: { value?: { pos?: number[] } | null } } }
  }).__G
  const override = g?.scene?.cameraOverride?.value
  if (override?.pos) return override.pos[1]
  return CAM[1]
}

// --- scene ------------------------------------------------------------------

const RenderScene = com((): Mountable<GfxNode> => {
  return (
    <group>
      <Post />
      <Surface material="concrete" geometry={GROUND} castShadow={false} />
      {getSpheres().map((sphere) => {
        const material = sphere.material
        const geometry = SPHERE
        const x = sphere.x
        const y = sphere.y
        const z = sphere.z
        return <Surface material={material} geometry={geometry} x={x} y={y} z={z} />
      })}
      {BOXES.map((box) => {
        const material = box.material
        const geometry = box.geometry
        const x = box.x
        const z = box.z
        const rotationY = box.rotationY
        return <Surface material={material} geometry={geometry} x={x} z={z} rotationY={rotationY} />
      })}
      {PALLETS.map((pallet) => {
        const material = 'wood_pallet'
        const geometry = PALLET_GEOMETRY
        const x = pallet.x
        const y = pallet.y
        const z = pallet.z
        const rotationY = pallet.rotationY
        return <Surface material={material} geometry={geometry} x={x} y={y} z={z} rotationY={rotationY} />
      })}
      {WALL.map((part) => {
        const material = 'concrete_dirty'
        const geometry = part.geometry
        const x = part.x
        const y = part.y
        const z = part.z
        return <Surface material={material} geometry={geometry} x={x} y={y} z={z} />
      })}
      {FRAME.map((part) => {
        const material = 'steel_dark'
        const geometry = part.geometry
        const x = part.x
        const y = part.y
        const z = part.z
        return <Surface material={material} geometry={geometry} x={x} y={y} z={z} />
      })}
      <Surface material={EMISSIVE_BAR} geometry={EMISSIVE_BAR_GEOMETRY} x={-12} y={3.6} z={-6} />
      <Surface material={EMISSIVE_BULB} geometry={SMALL_SPHERE} x={4.6} y={1.02} z={1.6} />
    </group>
  )
})

/** Showcase registration for `?show=render`. */
export const renderShowcase: ShowcaseModule = {
  Scene: RenderScene,
  view: () => ({
    cam: CAM,
    target: TARGET,
    update: () => {
      const digit = Math.round(currentCameraY() * 1000) % 10
      postParams.damage = digit === 1 ? 0.8 : 0
      postParams.lowHealth = digit === 2 ? 0.85 : 0
      postParams.ads = digit === 3 ? 1 : 0
      postParams.flash = digit === 4 ? 0.35 : 0
      postParams.fade = digit === 5 ? 0.5 : 0
    },
  }),
}
