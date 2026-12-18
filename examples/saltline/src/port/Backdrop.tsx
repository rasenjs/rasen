/**
 * Backdrop JSX view — renders the batches built by `createBackdrop`.
 *
 * Static batches are drawn with the shared `<Surface>` (catalog materials,
 * vertex colours auto-detected). The animated parts (crane spreader, ship
 * radar, boat hull, gulls, lamps) are driven by reactive refs updated from the
 * showcase's `update(dt)` hook.
 */

import { com, each, type Mountable } from '@rasenjs/core'
import type { GfxNode } from '@rasenjs/gfx'
import { Surface } from '../materials/index.ts'
import { LabelMaterial } from './labels.tsx'
import { GullMaterial, LampMaterial } from './lamps.tsx'
import type { BackdropState } from './backdrop.ts'
import type { BuiltBatch } from './backdrop-geometry.ts'

/** Render a list of merged batches with the shared `<Surface>` component. */
const BatchList = com((props: { batches: BuiltBatch[] }): Mountable<GfxNode> => {
  const batches = props.batches
  return (
    <group>
      {each(batches, (b) => {
        const geometry = b.geometry
        const material = b.mat.spec ?? b.mat.name
        const castShadow = b.cast
        return <Surface material={material} geometry={geometry} castShadow={castShadow} />
      })}
    </group>
  )
})

/** Props for `Backdrop`. */
export interface BackdropProps {
  backdrop: BackdropState
}

/** JSX view rendering a built `Backdrop`, including animated sub-groups. */
export const Backdrop = com((props: BackdropProps): Mountable<GfxNode> => {
  const backdrop = props.backdrop
  const time = backdrop.time
  const boatBase = backdrop.boatBase
  const boatX = boatBase[0]
  const boatZ = boatBase[2]
  const boatY = backdrop.boatY
  const boatHullX = backdrop.boatHullX
  const boatHullZ = backdrop.boatHullZ
  const boatRotY = -Math.PI / 2
  const spreaderX = backdrop.spreaderX
  const spreaderZ = backdrop.spreaderZ
  const radarY = backdrop.radarY
  const spreaderPos = backdrop.crane?.spreaderPos ?? [0, 0, 0]
  const spreaderPX = spreaderPos[0]
  const spreaderPY = spreaderPos[1]
  const spreaderPZ = spreaderPos[2]
  const radarPos = backdrop.ship?.radarPos ?? [0, 0, 0]
  const radarPX = radarPos[0]
  const radarPY = radarPos[1]
  const radarPZ = radarPos[2]
  const skylineBatches = backdrop.skyline?.batches ?? []
  const craneBatches = backdrop.crane?.batches ?? []
  const spreaderBatches = backdrop.crane?.spreader ?? []
  const shipBatches = backdrop.ship?.batches ?? []
  const radarBatches = backdrop.ship?.radar ?? []
  const boatBatches = backdrop.boat?.batches ?? []
  const boatRopes = backdrop.boatRopes
  const boatLamps = backdrop.boat?.lamps ?? null
  const lamps = backdrop.lamps
  const gulls = backdrop.gulls
  const labels = backdrop.labels

  return (
    <group>
      {skylineBatches.length > 0 && <BatchList batches={skylineBatches} />}
      {craneBatches.length > 0 && <BatchList batches={craneBatches} />}
      {spreaderBatches.length > 0 && (
        <group
          x={spreaderPX}
          y={spreaderPY}
          z={spreaderPZ}
          rotationX={spreaderX.value}
          rotationZ={spreaderZ.value}
        >
          <BatchList batches={spreaderBatches} />
        </group>
      )}
      {shipBatches.length > 0 && <BatchList batches={shipBatches} />}
      {radarBatches.length > 0 && (
        <group x={radarPX} y={radarPY} z={radarPZ} rotationY={radarY.value}>
          <BatchList batches={radarBatches} />
        </group>
      )}
      {boatBatches.length > 0 && (
        <group x={boatX} y={boatY.value} z={boatZ} rotationY={boatRotY}>
          <group rotationX={boatHullX.value} rotationZ={boatHullZ.value}>
            <BatchList batches={boatBatches} />
            {boatRopes.length > 0 && <BatchList batches={boatRopes} />}
            {boatLamps && <LampMaterial geometry={boatLamps} time={time} />}
          </group>
        </group>
      )}
      {labels.length > 0 && (
        <group>
          {each(labels, (label) => (
            <LabelMaterial label={label} />
          ))}
        </group>
      )}
      {gulls && <GullMaterial geometry={gulls} time={time} />}
      {lamps && <LampMaterial geometry={lamps} time={time} />}
    </group>
  )
})
