/**
 * `?show=fx` — the effects showcase (the original's `showcaseEffects`).
 *
 * Three target boxes (concrete, painted metal, wood pallet) sit in front of the
 * camera while the showcase fires impacts, tracers, shell casings and periodic
 * explosions at them, plus three continuous emitters (steam, fire, drip).
 *
 * URL params (matching the original):
 *   ?fxshow=all|impact|explosion|tracer   which effects to run
 *   ?fxhold=muzzle                        hold the muzzle flash on screen
 *   ?fxsize=<n>                           fixed explosion size
 *   ?fxt=<seconds>                        pre-simulate before the first frame
 */

import { com, type Mountable } from '@rasenjs/core'
import type { GfxNode } from '@rasenjs/gfx'
import { Surface } from '../materials/index.ts'
import { createEventBus } from '../tools/events.ts'
import { beveledBoxGeometry, planeGeometry } from '../tools/geometry.ts'
import { getMaterial } from '../materials/index.ts'
import type { ShowcaseModule } from './types'
import {
  createEffects,
  EffectsView,
  type Effects,
  type ImpactPayload,
  type RaycastHit,
  type Vec3,
} from '../effects/index.ts'

// ---------------------------------------------------------------------------
// Local physics: the three showcase boxes + the ground plane
// ---------------------------------------------------------------------------

/** Axis-aligned hit targets with their impact surface name. */
const BOXES = [
  { min: [-4.5, 0, -0.15], max: [-1.9, 2.2, 0.15], surface: 'concrete' },
  { min: [-1.1, 0, -0.04], max: [1.1, 2, 0.04], surface: 'metal' },
  { min: [2.6, 0, -0.6], max: [3.8, 1.2, 0.6], surface: 'wood' },
] as const

/** Raycast against the three showcase boxes and the ground plane. */
function showcaseRaycast(origin: Vec3, dir: Vec3, maxDist: number): RaycastHit | null {
  let best: RaycastHit | null = null
  let bestDist = maxDist
  for (const box of BOXES) {
    let tmin = 0
    let tmax = maxDist
    let axis = -1
    let sign = 0
    let hit = true
    for (let i = 0; i < 3; i++) {
      const originCoord = i === 0 ? origin.x : i === 1 ? origin.y : origin.z
      const dirCoord = i === 0 ? dir.x : i === 1 ? dir.y : dir.z
      const boxMin = box.min[i]
      const boxMax = box.max[i]
      if (Math.abs(dirCoord) < 1e-8) {
        if (originCoord < boxMin || originCoord > boxMax) {
          hit = false
          break
        }
      } else {
        let tNear = (boxMin - originCoord) / dirCoord
        let tFar = (boxMax - originCoord) / dirCoord
        let axisSign = -1
        if (tNear > tFar) {
          const tmp = tNear
          tNear = tFar
          tFar = tmp
          axisSign = 1
        }
        if (tNear > tmin) {
          tmin = tNear
          axis = i
          sign = axisSign
        }
        if (tFar < tmax) tmax = tFar
        if (tmin > tmax) {
          hit = false
          break
        }
      }
    }
    if (hit && tmin >= 0 && tmin < bestDist) {
      bestDist = tmin
      const normal = { x: 0, y: 0, z: 0 }
      if (axis === 0) normal.x = sign
      else if (axis === 1) normal.y = sign
      else normal.z = sign
      best = {
        point: {
          x: origin.x + dir.x * tmin,
          y: origin.y + dir.y * tmin,
          z: origin.z + dir.z * tmin,
        },
        normal,
        surface: box.surface,
      }
    }
  }
  if (dir.y < -1e-8) {
    const t = -origin.y / dir.y
    if (t >= 0 && t < bestDist) {
      bestDist = t
      best = {
        point: { x: origin.x + dir.x * t, y: 0, z: origin.z + dir.z * t },
        normal: { x: 0, y: 1, z: 0 },
        surface: 'concrete',
      }
    }
  }
  return best
}

// ---------------------------------------------------------------------------
// Shared effects instance
// ---------------------------------------------------------------------------

const CAMERA_POS: Vec3 = { x: 0.3, y: 1.6, z: 7.2 }
const events = createEventBus()
let effects: Effects | null = null

function getEffects(): Effects {
  if (!effects) {
    effects = createEffects({
      raycast: showcaseRaycast,
      events,
      cameraPos: CAMERA_POS,
      getMaterialColor: (name) => {
        try {
          return getMaterial(name).tint
        } catch {
          return null
        }
      },
    })
  }
  return effects
}

// ---------------------------------------------------------------------------
// Scene
// ---------------------------------------------------------------------------

const GROUND = planeGeometry(400, 400, 0)
const BOX_CONCRETE = beveledBoxGeometry(2.6, 2.2, 0.3, 0.02)
const BOX_METAL = beveledBoxGeometry(2.2, 2, 0.08, 0.01)
const BOX_WOOD = beveledBoxGeometry(1.2, 1.2, 1.2, 0.015)

const Scene = com((): Mountable<GfxNode> => {
  const fx = getEffects()
  return (
    <group>
      <Surface material="asphalt" geometry={GROUND} />
      <Surface material="concrete" geometry={BOX_CONCRETE} x={-3.2} y={1.1} z={0} />
      <Surface material="paint_blue" geometry={BOX_METAL} x={0} y={1} z={0} />
      <Surface material="wood_pallet" geometry={BOX_WOOD} x={3.2} y={0.6} z={0} />
      <EffectsView effects={fx} />
    </group>
  )
})

// ---------------------------------------------------------------------------
// Showcase logic
// ---------------------------------------------------------------------------

function normalize(v: Vec3): Vec3 {
  const len = Math.hypot(v.x, v.y, v.z) || 1
  v.x /= len
  v.y /= len
  v.z /= len
  return v
}

/** Showcase module registration for `?show=fx`. */
export const fxShowcase: ShowcaseModule = {
  Scene,
  view: () => {
    const fx = getEffects()
    const params = new URLSearchParams(location.search)
    const mode = params.get('fxshow') || 'all'
    const hold = params.get('fxhold')
    const fxsizeParam = +(params.get('fxsize') || 0)
    const fxt = +(params.get('fxt') || 0)

    // Alternating tracer sources, a launcher for animated tracers, and the
    // point from which shell casings are ejected.
    const leftOrigin: Vec3 = { x: -6.5, y: 1.5, z: 7 }
    const rightOrigin: Vec3 = { x: 6.5, y: 1.4, z: 7 }
    const tracerSource: Vec3 = { x: 5.2, y: 1.3, z: 3.2 }
    const shellSource: Vec3 = { x: -4.6, y: 1.35, z: 4.2 }
    // Scratch vectors reused every frame (aim point, shot direction, target).
    const aimPoint: Vec3 = { x: 0, y: 0, z: 0 }
    const shotDir: Vec3 = { x: 0, y: 0, z: 0 }
    const targetPoint: Vec3 = { x: 0, y: 0, z: 0 }
    const impact: ImpactPayload = {
      point: { x: 0, y: 0, z: 0 },
      normal: { x: 0, y: 1, z: 0 },
      surface: 'concrete',
      dir: { x: 0, y: 0, z: 0 },
      enemy: null,
      from: 'player',
    }

    let elapsed = 0
    let impactCounter = 0
    let shotCounter = 0
    let explosionVariant = 0
    let impactTimer = 0
    let tracerTimer = 0.2
    let shellTimer = 0
    let explosionTimer = 3.4
    let preRolled = false
    let frozen = false
    let shotWrapped = false

    const runImpacts = mode === 'all' || mode === 'impact'
    const runExplosions = mode === 'all' || mode === 'explosion'
    const runTracers = mode === 'all' || mode === 'tracer'
    const explosionInterval = mode === 'explosion' ? 2.4 : 3.5
    if (mode === 'explosion') explosionTimer = 0.6

    if (mode === 'all' || mode === 'impact') {
      fx.addEmitter({ x: -6.2, y: 0.05, z: -1.5 }, 'steam')
      fx.addEmitter({ x: 5.6, y: 0, z: 1.6 }, 'fire')
      fx.addEmitter({ x: 0.4, y: 2.6, z: 1.6 }, 'drip')
    }

    /** Fire one scripted impact at one of the showcase targets. */
    function spawnImpactAt(index: number): void {
      const origin = shotCounter++ % 2 ? rightOrigin : leftOrigin
      impact.enemy = null
      impact.from = 'player'
      if (index === 5) {
        impact.point.x = -1.5 + Math.random() * 0.3
        impact.point.y = 2.5 + Math.random() * 0.3
        impact.point.z = 0.8
        impact.normal.x = origin.x - impact.point.x
        impact.normal.y = origin.y - impact.point.y
        impact.normal.z = origin.z - impact.point.z
        normalize(impact.normal)
        impact.surface = 'enemy'
        impact.enemy = {}
        impact.dir.x = impact.point.x - origin.x
        impact.dir.y = impact.point.y - origin.y
        impact.dir.z = impact.point.z - origin.z
        normalize(impact.dir)
        fx.tracer(origin, impact.point)
        events.emit('impact', impact)
        return
      }
      if (index === 0) {
        aimPoint.x = -3.2 + (Math.random() - 0.5) * 2
        aimPoint.y = 0.4 + Math.random() * 1.5
        aimPoint.z = 0
      } else if (index === 1 || index === 7) {
        aimPoint.x = (Math.random() - 0.5) * 1.8
        aimPoint.y = 0.3 + Math.random() * 1.5
        aimPoint.z = 0
      } else if (index === 2) {
        aimPoint.x = 3.2 + (Math.random() - 0.5) * 0.9
        aimPoint.y = 0.2 + Math.random() * 0.9
        aimPoint.z = 0.6
      } else if (index === 3) {
        aimPoint.x = -1.6 + (Math.random() - 0.5) * 1.2
        aimPoint.y = 0
        aimPoint.z = 2.2 + Math.random()
      } else if (index === 4) {
        aimPoint.x = 1.5 + (Math.random() - 0.5) * 0.8
        aimPoint.y = 0
        aimPoint.z = 2.6 + Math.random() * 0.8
      } else {
        aimPoint.x = 3.4 + (Math.random() - 0.5)
        aimPoint.y = 0
        aimPoint.z = 2.4 + Math.random() * 0.6
      }
      shotDir.x = aimPoint.x - origin.x
      shotDir.y = aimPoint.y - origin.y
      shotDir.z = aimPoint.z - origin.z
      normalize(shotDir)
      const hit = showcaseRaycast(origin, shotDir, 100)
      if (hit) {
        impact.point.x = hit.point.x
        impact.point.y = hit.point.y
        impact.point.z = hit.point.z
        impact.normal.x = hit.normal.x
        impact.normal.y = hit.normal.y
        impact.normal.z = hit.normal.z
        impact.dir.x = shotDir.x
        impact.dir.y = shotDir.y
        impact.dir.z = shotDir.z
        impact.surface =
          index === 4 ? 'water' : index === 6 ? 'dirt' : hit.surface || 'concrete'
        fx.tracer(origin, impact.point)
        events.emit('impact', impact)
      }
    }

    function step(dt: number): void {
      elapsed += dt
      if (hold === 'muzzle') {
        fx.muzzleFlash({ x: 0, y: 1.3, z: 3 }, { x: 1, y: 0, z: 0 }, { scale: 1 })
        fx.muzzleFlash({ x: 2.5, y: 1.3, z: 3 }, { x: -0.5, y: 0, z: 0.86 }, { scale: 1.6 })
      }
      if (runImpacts) {
        impactTimer -= dt
        while (impactTimer <= 0) {
          impactTimer += mode === 'impact' ? 0.09 : 0.13
          spawnImpactAt(impactCounter++ % 8)
        }
      }
      if (runTracers) {
        tracerTimer -= dt
        if (tracerTimer <= 0) {
          tracerTimer += mode === 'tracer' ? 0.16 : 0.45
          targetPoint.x = -5 + Math.random() * 3
          targetPoint.y = 1.2 + Math.random() * 0.8
          targetPoint.z = 6 + Math.random() * 2
          shotDir.x = targetPoint.x - tracerSource.x
          shotDir.y = targetPoint.y - tracerSource.y
          shotDir.z = targetPoint.z - tracerSource.z
          normalize(shotDir)
          fx.muzzleFlash(tracerSource, shotDir, { scale: 1 })
          fx.tracer(tracerSource, targetPoint, { color: 16730658, speed: 120 })
          if (mode === 'tracer') {
            targetPoint.x = 6
            targetPoint.y = 1 + Math.random() * 1.5
            targetPoint.z = -6 - Math.random() * 6
            // Reuse aimPoint as the origin of the return tracer.
            aimPoint.x = -7
            aimPoint.y = 1.6
            aimPoint.z = 6.5
            fx.tracer(aimPoint, targetPoint, { speed: 200 })
          }
        }
        shellTimer -= dt
        if (shellTimer <= 0) {
          shellTimer += 0.22
          targetPoint.x = 1.6 + Math.random() * 0.8
          targetPoint.y = 1.6 + Math.random() * 0.8
          targetPoint.z = 0.4 + (Math.random() - 0.5) * 0.8
          fx.shell(shellSource, targetPoint)
        }
      }
      if (runExplosions) {
        explosionTimer -= dt
        if (explosionTimer <= 0) {
          explosionTimer += explosionInterval
          const size = fxsizeParam || 1 + (explosionVariant++ % 3)
          targetPoint.x = mode === 'explosion' ? 0 : 7
          targetPoint.y = 0.25
          targetPoint.z = mode === 'explosion' ? 3.5 : -3.5
          fx.explosion(targetPoint, size)
        }
      }
    }

    function wrapSetShot(): void {
      if (shotWrapped) return
      const original = window.__setShot as
        | ((shot: { cam?: string; fov?: number; exposure?: number; fxage?: number; fxsize?: number }) => void)
        | undefined
      if (!original) return
      shotWrapped = true
      window.__setShot = (shot) => {
        const s = shot as { fxage?: number; fxsize?: number }
        if (s && s.fxage !== undefined) {
          fx.clear()
          targetPoint.x = 0
          targetPoint.y = 0.25
          targetPoint.z = 3.5
          fx.explosion(targetPoint, +(s.fxsize || 1.2))
          const age = +s.fxage
          for (let t = 0; t < age - 1e-6; t += 1 / 60) {
            fx.update(1 / 60, CAMERA_POS)
          }
          fx.update(0, CAMERA_POS)
          frozen = true
        }
        original(shot)
      }
    }

    return {
      cam: mode === 'explosion' ? [0, 2, 12.5] : [0.3, 1.6, 7.2],
      target: mode === 'explosion' ? [0, 2.2, 3.5] : [0.2, 1, 0],
      update(dt: number) {
        wrapSetShot()
        if (!preRolled) {
          preRolled = true
          for (let t = 0; t < fxt; t += 1 / 30) {
            step(1 / 30)
            fx.update(1 / 30, CAMERA_POS)
          }
        }
        if (!frozen) {
          step(dt)
          fx.update(dt, CAMERA_POS)
        }
      },
    }
  },
}
