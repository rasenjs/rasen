/**
 * Backdrop assembly — the original's `src/world/backdrop/backdrop.js`.
 *
 * Builds the boat, crane, ship, skyline, gulls and blinking lamps, and exposes
 * the per-frame animation state as reactive refs. The JSX view lives in
 * `view.tsx`; the showcase module in `src/showcases/backdrop.tsx` wires the
 * camera and update hook.
 */

import { ref, type SignalRef } from '@rasenjs/reactive-signals'
import {
  Batch,
  LampBatch,
  Vec3,
  catenary,
  mat,
  polylineGeo,
  type BuiltBatch,
  type LabelDraw,
  type LampGeometry,
} from './backdrop-geometry.ts'
import { buildCrane, type Collider, type CraneResult } from './cranes.ts'
import { buildBoat, buildShip, type BoatResult, type ShipResult } from './ships.ts'
import { buildGulls, buildSkyline, type GullGeometry, type SkylineResult } from './skyline.ts'

/** Selectable subset of the backdrop for showcase/performance tests. */
export type BackdropPart = 'crane' | 'ship' | 'boat' | 'sky'

/** Options for `createBackdrop`. */
export interface BackdropOptions {
  /** Build only this part (defaults to all parts). */
  only?: BackdropPart | null
  /** Use showcase boat placement (no bobbing) and skip mooring ropes. */
  showcase?: boolean
}

/** Backdrop geometry, reactive animation state and update hook. */
export interface BackdropState {
  only: BackdropPart | null
  showcase: boolean
  boatBase: [number, number, number]
  boat: BoatResult | null
  boatRopes: BuiltBatch[]
  crane: CraneResult | null
  ship: ShipResult | null
  skyline: SkylineResult | null
  gulls: GullGeometry | null
  lamps: LampGeometry | null
  labels: LabelDraw[]
  time: SignalRef<number>
  spreaderX: SignalRef<number>
  spreaderZ: SignalRef<number>
  radarY: SignalRef<number>
  boatY: SignalRef<number>
  boatHullX: SignalRef<number>
  boatHullZ: SignalRef<number>
  colliders: Collider[]
  extractionPoint: [number, number, number]
  shipName: string
  craneId: string
  update: (dt: number) => void
  stats: { tris: number; drawCalls: number }
}

/**
 * Build the harbour backdrop — original minified assembly function.
 *
 * @param opts - Part filter and showcase mode
 * @returns Backdrop geometry plus reactive animation refs and update hook
 */
export function createBackdrop(opts: BackdropOptions = {}): BackdropState {
  const only = opts.only ?? null
  const showcase = !!opts.showcase
  const enabled = (part: BackdropPart): boolean => !only || only === part

  const lamps = new LampBatch()
  const boatBase: [number, number, number] = showcase ? [24, 0.34, 15] : [31.5, -1.6, 21]

  let boat: BoatResult | null = null
  let boatRopes: BuiltBatch[] = []
  if (enabled('boat')) {
    boat = buildBoat(lamps)
    if (!showcase) {
      const ropeBatch = new Batch()
      const rope = mat('rope')
      ropeBatch.add(
        rope,
        polylineGeo(catenary(new Vec3(3.2, 0.95, 0.05), new Vec3(4.6, 2.12, 2.3), 0.22, 7), 0.016, 5)
      )
      ropeBatch.add(
        rope,
        polylineGeo(catenary(new Vec3(-3.25, 0.82, 0.95), new Vec3(-4.6, 2.12, 2.3), 0.2, 7), 0.016, 5)
      )
      boatRopes = ropeBatch.build({ cast: false, recv: false })
    }
  }

  let crane: CraneResult | null = null
  if (enabled('crane')) crane = buildCrane(lamps)

  let ship: ShipResult | null = null
  if (enabled('ship')) ship = buildShip(lamps)

  let skyline: SkylineResult | null = null
  if (enabled('sky')) skyline = buildSkyline(lamps)

  const gulls = enabled('sky') || enabled('crane') ? buildGulls(12) : null
  const lampGeo = lamps.build()
  const labels: LabelDraw[] = []
  if (crane) labels.push(...crane.labels)
  if (ship) labels.push(...ship.labels)

  const time = ref(0)
  const spreaderX = ref(0)
  const spreaderZ = ref(0)
  const radarY = ref(0)
  const boatY = ref(boatBase[1])
  const boatHullX = ref(0)
  const boatHullZ = ref(0)

  function update(dt: number): void {
    time.value += dt
    const x = time.value
    if (crane) {
      spreaderX.value = 0.012 * Math.sin(x * 0.52) + 0.004 * Math.sin(x * 1.31 + 1)
      spreaderZ.value = 0.009 * Math.sin(x * 0.41 + 1.1)
    }
    if (ship) radarY.value = x * 1.9
    if (boat) {
      boatY.value =
        boatBase[1] +
        (showcase ? 0 : 0.05 * Math.sin(x * 1.15) + 0.025 * Math.sin(x * 2.3 + 1.3))
      boatHullX.value = 0.05 * Math.sin(x * 0.9 + 0.4) + 0.016 * Math.sin(x * 2.1)
      boatHullZ.value = 0.02 * Math.sin(x * 1.3 + 2)
    }
  }
  update(0)

  const colliders: Collider[] = []
  if (crane) colliders.push(...crane.colliders)
  if (ship) colliders.push(...ship.colliders)
  if (boat && !showcase) {
    colliders.push({ min: [30.25, -1.7, 17.4], max: [32.8, -0.7, 24.6] })
  }

  let tris = 0
  let drawCalls = 0
  const count = (batches: BuiltBatch[] | null | undefined): void => {
    if (!batches) return
    for (const b of batches) {
      drawCalls++
      tris += b.geometry.vertices.length / 9
    }
  }
  count(boat?.batches)
  count(boatRopes)
  count(crane?.batches)
  count(crane?.spreader)
  count(ship?.batches)
  count(ship?.radar)
  count(skyline?.batches)
  if (boat?.lamps) {
    drawCalls++
    tris += boat.lamps.vertices.length / 9
  }
  if (lampGeo) {
    drawCalls++
    tris += lampGeo.vertices.length / 9
  }
  if (gulls) {
    drawCalls++
    tris += gulls.vertices.length / 9
  }

  return {
    only,
    showcase,
    boatBase,
    boat,
    boatRopes,
    crane,
    ship,
    skyline,
    gulls,
    lamps: lampGeo,
    labels,
    time,
    spreaderX,
    spreaderZ,
    radarY,
    boatY,
    boatHullX,
    boatHullZ,
    colliders,
    extractionPoint: [30, 0, 20],
    shipName: 'KITTIWAKE',
    craneId: 'SALTLINE 04',
    update,
    stats: { tris: Math.round(tris), drawCalls },
  }
}
