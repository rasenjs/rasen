/**
 * Pots and marks — the bloom animation.
 *
 * A pot is a vessel plus a bud that morphs into a peony. The original uses
 * three.js morph targets; here the 13-step morph is baked on the CPU and the
 * active step pair is blended into the geometry's vertex buffers each frame.
 */

import { mergeGeos, type Geo } from './geo'
import { buildBloomMorph, type BloomMorph, type Models } from './models'
import type { PotView } from './actor'

export interface PotGeo {
  vessel: Geo
  closed: Geo
  open: Geo
  morph: BloomMorph
}

export function buildPotGeos(models: Models): { terracotta: PotGeo; ivory: PotGeo } {
  const morph = buildBloomMorph(models.bud, models.peony)
  const make = (vessel: Geo): PotGeo => ({
    vessel,
    closed: mergeGeos([vessel, models.bud]),
    open: mergeGeos([vessel, models.peony]),
    morph,
  })
  return { terracotta: make(models.terracotta), ivory: make(models.ivory) }
}

const clamp01 = (v: number): number => Math.min(1, Math.max(0, v))

/** One pot's bloom state: swaps geometry at the ends, blends the morph between. */
export class Pot {
  vesselGeo: Geo
  morphGeo: Geo
  amount = 0
  view: PotView = { x: 0, y: 0.013, z: 0, amount: 0, dest: 0, cell: 0, burst: false }

  constructor(private geos: PotGeo) {
    this.vesselGeo = geos.closed
    this.morphGeo = {
      vertices: new Float32Array(geos.morph.count * 3),
      normals: new Float32Array(geos.morph.count * 3),
      colors: geos.morph.colors,
      indices: geos.morph.indices,
    }
  }

  bloom(amount: number): void {
    amount = clamp01(amount)
    this.amount = amount
    const visible = amount !== 0 && amount !== 1
    this.vesselGeo = amount === 0 ? this.geos.closed : amount === 1 ? this.geos.open : this.geos.vessel
    if (!visible) return
    const steps = this.geos.morph.steps
    const normals = this.geos.morph.normals
    const r = amount * 12
    const y = Math.min(11, Math.floor(r))
    const t = r - y
    const a = steps[y], b = steps[y + 1]
    const na = normals[y], nb = normals[y + 1]
    const out = this.morphGeo.vertices
    const outN = this.morphGeo.normals!
    for (let i = 0; i < out.length; i++) {
      out[i] = a[i] + (b[i] - a[i]) * t
      outN[i] = na[i] + (nb[i] - na[i]) * t
    }
  }
}

/** A goal mark: the seal appears once the pot starts blooming. */
export class Mark {
  sealVisible = false
  scale = 1
  x = 0
  z = 0
  targetGeo: Geo
  sealGeo: Geo

  constructor(targetGeo: Geo, sealGeo: Geo) {
    this.targetGeo = targetGeo
    this.sealGeo = sealGeo
  }

  bloom(amount: number): void {
    this.sealVisible = amount >= 0.19
    this.scale = 1 + 0.074 * Math.sin(Math.PI * clamp01((amount - 0.19) / (0.97 - 0.19)))
  }
}
