/**
 * Level prop helpers.
 *
 * Prop geometry comes from the shared props module (`../props`), which carries
 * the full builders, vertex colours and decal placements. The level module
 * only keeps the shed's rotating exhaust fan here.
 */

import { boxGeometry, cylinderGeometry } from '../tools/geometry.ts'
import { mergeSurfaceGeometries, type SurfaceGeometry } from '../materials/index.ts'
import { placeGeometry, rodGeometry, torusGeometry, type Vec3 } from './geometry.ts'
import type { PropMaterial, PropPart } from './props/index.ts'

export { buildProp, PROP_SIZES } from './props/index.ts'
export type { PropCollider, PropMaterial, PropOptions, PropPart, PropResult } from './props/index.ts'

class FanBuilder {
  private buckets = new Map<string, { material: PropMaterial; geos: SurfaceGeometry[] }>()

  add(material: PropMaterial, geo: SurfaceGeometry, opts?: { p?: Vec3; r?: Vec3 }): this {
    const key = typeof material === 'string' ? material : material.name
    let bucket = this.buckets.get(key)
    if (!bucket) {
      bucket = { material, geos: [] }
      this.buckets.set(key, bucket)
    }
    bucket.geos.push(placeGeometry(geo, opts?.p ?? [0, 0, 0], opts?.r ?? [0, 0, 0]))
    return this
  }

  box(
    material: PropMaterial,
    w: number,
    h: number,
    d: number,
    x: number,
    y: number,
    z: number,
    opts?: { r?: Vec3 }
  ): this {
    return this.add(material, boxGeometry(w, h, d), { p: [x, y, z], r: opts?.r })
  }

  cyl(
    material: PropMaterial,
    radius: number,
    height: number,
    x: number,
    y: number,
    z: number,
    opts?: { axis?: 'x' | 'y' | 'z'; seg?: number }
  ): this {
    const geo = cylinderGeometry(radius, radius, height, opts?.seg ?? 12, false)
    const rot: Vec3 =
      opts?.axis === 'x'
        ? [0, 0, Math.PI / 2]
        : opts?.axis === 'z'
          ? [Math.PI / 2, 0, 0]
          : [0, 0, 0]
    return this.add(material, geo, { p: [x, y, z], r: rot })
  }

  rod(material: PropMaterial, a: Vec3, b: Vec3, radius: number, opts?: { seg?: number }): this {
    return this.add(material, rodGeometry(a, b, radius, opts?.seg ?? 6))
  }

  parts(): PropPart[] {
    const out: PropPart[] = []
    for (const bucket of this.buckets.values()) {
      out.push({ material: bucket.material, geometry: mergeSurfaceGeometries(bucket.geos) })
    }
    return out
  }
}

/** The shed's rotating exhaust fan (the original's dynamic `ue` group). */
export function buildFan(): PropPart[] {
  const b = new FanBuilder()
  const ring = torusGeometry(0.58, 0.05, 8, 28)
  b.add('steel_galv', ring, { p: [0.09, 0, 0], r: [0, Math.PI / 2, 0] })
  const ring2 = torusGeometry(0.58, 0.035, 6, 28)
  b.add('steel_galv', ring2, { p: [-0.11, 0, 0], r: [0, Math.PI / 2, 0] })
  for (const a of [0.4, 0.4 + Math.PI / 2]) {
    b.rod('steel_galv', [0.15, -Math.sin(a) * 0.56, -Math.cos(a) * 0.56], [0.15, Math.sin(a) * 0.56, Math.cos(a) * 0.56], 0.012)
  }
  for (const a of [0, (Math.PI * 2) / 3, (Math.PI * 4) / 3]) {
    b.rod('steel_galv', [-0.13, Math.sin(a) * 0.56, Math.cos(a) * 0.56], [-0.13, 0, 0], 0.014)
  }
  b.cyl('steel_dark', 0.13, 0.26, -0.17, 0, 0, { axis: 'x', seg: 12 })
  for (let i = 0; i < 5; i++) {
    // Rotate the blade around the hub axis (X) and offset it outward.
    const angle = (i / 5) * Math.PI * 2
    const geo = placeGeometry(boxGeometry(0.012, 0.42, 0.2), [0, 0.3, 0], [0, 0.5, 0])
    b.add('steel_worn', geo, { r: [angle, 0, 0] })
  }
  b.cyl('steel_dark', 0.1, 0.1, 0, 0, 0, { axis: 'x', seg: 12 })
  return b.parts()
}
