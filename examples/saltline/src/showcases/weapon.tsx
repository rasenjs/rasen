/**
 * `?show=weapon` — the weapon showcase.
 *
 * Port of the original `showcaseWeapon()` in `src/weapons/weapon.js`. The
 * default pose is the hip view model attached to the camera; `?wpose=` selects
 * the ADS / sprint / fire / reload / empty view-model poses or one of the
 * world-space inspection poses (`side`, `right`, `top`, `hands`, `rhand`,
 * `muzzle`, `optic`, `lower`). `?wlook=` picks the hip camera direction and
 * `?wt=` freezes a reload at a given time.
 */

import { com, type Mountable } from '@rasenjs/core'
import type { GfxNode } from '@rasenjs/gfx'
import { ref } from '@rasenjs/reactive-signals'
import type { ShowcaseModule } from './types'
import { createMarkingsCanvas } from '../rifle/accessories.ts'
import { Mat4, Quat, Vec3, quatToEulerXYZ } from '../rifle/math.ts'
import { createWeaponRig, type WeaponContext } from '../rifle/rig.ts'
import { Rifle } from '../rifle/Rifle.tsx'

type NamedPose = 'side' | 'right' | 'top' | 'hands' | 'rhand' | 'muzzle' | 'optic' | 'lower'
type ViewPose = 'hip' | 'ads' | 'sprint' | 'fire' | 'reload' | 'empty'
type Pose = NamedPose | ViewPose

const NAMED_POSES: Record<
  NamedPose,
  [number, [number, number, number], [number, number, number], number]
> = {
  side: [Math.PI, [1.12, 1.3, 0.11], [0, 1.235, 0.11], 30],
  right: [0, [1.12, 1.3, -0.11], [0, 1.235, -0.11], 30],
  top: [Math.PI * 0.86, [0.62, 1.8, -0.42], [0, 1.24, 0.12], 32],
  hands: [Math.PI, [0.4, 1.4, 0.02], [0.02, 1.215, 0.25], 30],
  rhand: [0, [0.36, 1.22, 0.27], [0.03, 1.16, 0.09], 30],
  muzzle: [Math.PI, [0.26, 1.37, 0.98], [0, 1.262, 0.44], 30],
  optic: [Math.PI, [0.2, 1.4, -0.26], [0, 1.31, 0.02], 30],
  lower: [Math.PI, [0.34, 1.26, 0.04], [0, 1.2, 0.03], 30],
}

const LOOKS: Record<string, [number, number, number]> = {
  south: [0.28, -0.01, 1],
  east: [1, 0, 0.25],
  north: [-0.2, -0.01, -1],
  west: [-1, 0, 0.1],
  nw: [-0.75, -0.01, -0.65],
}

function cameraQuat(cam: [number, number, number], target: [number, number, number]): Quat {
  const forward = new Vec3(
    target[0] - cam[0],
    target[1] - cam[1],
    target[2] - cam[2]
  ).normalize()
  const up = new Vec3(0, 1, 0)
  const right = new Vec3().crossVectors(forward, up).normalize()
  const up2 = new Vec3().crossVectors(right, forward).normalize()
  const back = forward.clone().negate()
  return new Quat().setFromRotationMatrix(new Mat4().makeBasis(right, up2, back))
}

const params = Object.fromEntries(new URLSearchParams(location.search))
const poseName = (params.wpose || 'hip') as Pose
const named = NAMED_POSES[poseName as NamedPose]

const input = {
  fire: false,
  ads: false,
  sprinting: false,
  speed: 0,
  onGround: true,
  crouching: false,
  look: { dx: 0, dy: 0 },
  move: { x: 0, y: 0 },
  pressed: () => false,
  alive: true,
}

const player = {
  alive: true,
  sprinting: false,
  speed: 0,
  onGround: true,
  crouching: false,
  vel: { y: 0 },
  eye: new Vec3(0, 1.68, 4),
  addRecoil: () => {},
  addShake: () => {},
}

const context: WeaponContext = {
  input,
  player,
  events: { emit: () => {} },
  rng: Math.random,
}

const rig = createWeaponRig('pac9', context)
rig.reset()

let cam: [number, number, number]
let target: [number, number, number]
let fov: number
let rootInScene = false

rig.debug.reloadT = null
rig.debug.flash = false
rig.debug.empty = false
rig.debug.freeze = !!named

if (named) {
  rootInScene = true
  rig.root.value = { x: 0, y: 1.25, z: 0, rx: 0, ry: named[0], rz: 0 }
  cam = named[1]
  target = named[2]
  fov = named[3]
  if (params.wt != null) {
    rig.debug.reloadT = +params.wt
    rig.debug.empty = !!params.wempty
  }
} else {
  const look = LOOKS[params.wlook] || LOOKS.south
  cam = [0, 1.68, 4]
  target = [cam[0] + look[0] * 50, cam[1] + look[1] * 50, cam[2] + look[2] * 50]
  fov = 74
  if (poseName === 'ads') {
    input.ads = true
    fov = 52
  }
  if (poseName === 'sprint') {
    player.sprinting = true
    player.speed = 6
  }
  if (poseName === 'fire') {
    rig.debug.flash = true
    if (params.wads) {
      input.ads = true
      fov = 52
    }
  }
  if (poseName === 'reload' || poseName === 'empty') {
    rig.debug.reloadT = params.wt != null ? +params.wt : 0.62
    rig.debug.empty = poseName === 'empty'
  }
  if (poseName === 'empty') rig.ammo = 0
}

rig.snap()
rig.update(0.016)
rig.snap()

// The markings atlas is drawn with the display fonts; redraw it once the
// webfonts are ready so the decals use the same glyphs as the original.
const markingsCanvas = ref(rig.markings.canvas)
if (typeof document !== 'undefined' && document.fonts) {
  document.fonts.ready
    .then(() => {
      markingsCanvas.value = createMarkingsCanvas()
    })
    .catch(() => {})
}

const camPos = new Vec3(cam[0], cam[1], cam[2])
const camQuat = cameraQuat(cam, target)
const camEuler = quatToEulerXYZ(camQuat)
const viewScale = Math.tan((fov * Math.PI) / 360) / Math.tan((54 * Math.PI) / 360)
context.camera = { fov, quaternion: camQuat, position: camPos }
context.viewCamera = { fov: 54 }

/** Showcase registration for `?show=weapon`. */
export const weaponShowcase: ShowcaseModule = {
  Scene: com((): Mountable<GfxNode> => {
    if (rootInScene) {
      return <Rifle rig={rig} markingsCanvas={markingsCanvas} />
    }
    return (
      <group
        x={camPos.x}
        y={camPos.y}
        z={camPos.z}
        rotationX={camEuler.x}
        rotationY={camEuler.y}
        rotationZ={camEuler.z}
      >
        <group scaleX={viewScale} scaleY={viewScale} scaleZ={1}>
          <Rifle rig={rig} markingsCanvas={markingsCanvas} />
        </group>
      </group>
    )
  }),
  view: () => ({
    cam,
    target,
    fov,
    update: (dt: number) => {
      rig.update(dt)
      if (poseName === 'fire') rig.debug.flash = true
    },
  }),
}
