/**
 * First-person weapon view — the PAC-9 rig rendered in camera space.
 *
 * The original attaches the weapon group to the camera and renders it with a
 * separate view camera (FOV 54). Here the weapon group follows the game camera
 * and is scaled by `tan(cameraFov / 2) / tan(viewFov / 2)` so it keeps the same
 * apparent size as the original view-camera pass.
 */

import { com, type Mountable } from '@rasenjs/core'
import type { GfxNode } from '@rasenjs/gfx'
import { computed } from '@rasenjs/reactive-signals'
import { PLAYER_DIMENSIONS } from '../config.ts'
import type { CameraState } from '../player/player.ts'
import type { WeaponRig } from './rig.ts'
import { Rifle } from '../rifle/Rifle.tsx'

/** Reactive view of the first-person weapon rig. */
export const RifleView = com(
  (props: {
    rig: WeaponRig
    camera: CameraState
    /** Reactive frame tick: the camera state is a plain mutable object, so the
     *  computed getters below must read a signal that changes every frame. */
    tick: { value: number }
  }): Mountable<GfxNode> => {
    const rig = props.rig
    const camera = props.camera
    const tick = props.tick
    const camX = computed(() => {
      void tick.value
      return camera.eye.x
    })
    const camY = computed(() => {
      void tick.value
      return camera.eye.y
    })
    const camZ = computed(() => {
      void tick.value
      return camera.eye.z
    })
    // The camera quaternion is YXZ (yaw, then pitch, then roll). gfx's group
    // composes Rx·Ry·Rz, so the rotation is split across nested groups:
    // outer Ry(yaw) → inner Rx(pitch) → inner Rz(roll) = Ry·Rx·Rz.
    const camYaw = computed(() => {
      void tick.value
      return camera.yaw
    })
    const camPitch = computed(() => {
      void tick.value
      return camera.pitch
    })
    const camRoll = computed(() => {
      void tick.value
      return camera.roll
    })
    // The original renders the view model with a second camera at the same
    // pose but a narrower FOV (`viewFov`). Scaling X/Y by tan(fov/2)/tan(viewFov/2)
    // while leaving Z untouched reproduces that projection exactly: the weapon
    // grows and moves outward from the screen centre like the view camera.
    // The scale sits on its own inner group so it is applied in camera space
    // (T · R · S), not in the weapon's local space.
    const scale = computed(() => {
      void tick.value
      return (
        Math.tan((camera.fov * Math.PI) / 360) /
        Math.tan((PLAYER_DIMENSIONS.viewFov * Math.PI) / 360)
      )
    })
    const visible = computed(() => rig.visible.value)
    return (
      <group visible={visible} x={camX} y={camY} z={camZ} rotationY={camYaw}>
        <group rotationX={camPitch}>
          <group rotationZ={camRoll}>
            <group scaleX={scale} scaleY={scale} scaleZ={1}>
              <Rifle rig={rig} />
            </group>
          </group>
        </group>
      </group>
    )
  }
)
