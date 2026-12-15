/**
 * The courier — an articulated low-poly runner.
 *
 * The original builds the character from nested three.js groups (player →
 * body → limbs / tail) and animates the group rotations every frame. The same
 * hierarchy is expressed here as Rasen JSX: `<group>` nodes for the joints and
 * `<mesh>` leaves for the parts, with the animation writing refs that the
 * groups read.
 */

import { ref, type SignalRef } from '@rasenjs/reactive-signals'
import { unref } from '@rasenjs/gfx'
import { linear, unitBox, unitCone, unitRock, unitRod, type UnitGeometry } from './geometry'
import { path, yaw } from './track'
import * as G from './game'

const NAVY = linear(0x232542)
const BLACK = linear(0x141529)
const SCARLET = linear(0xff2415)
const GOLD = linear(0xffa52e)
const SCARF_ALT = linear(0xf42511)

export const playerX = ref(0)
export const playerZ = ref(0)
export const playerYaw = ref(0)
export const bodyY = ref(1)
export const bodyRotX = ref(-0.21)
export const bodyRotY = ref(0)
export const bodyRotZ = ref(0)

interface Limb {
  k: number
  armRot: SignalRef<number>
  legRot: SignalRef<number>
  kneeRot: SignalRef<number>
}

export const limbs: Limb[] = [-1, 1].map((k) => ({
  k,
  armRot: ref(0),
  legRot: ref(0),
  kneeRot: ref(0),
}))

export const tail = Array.from({ length: 9 }, () => ({
  rotX: ref(0),
  rotY: ref(0),
}))

/** One static part of the courier: a unit geometry plus its local T·R·S. */
interface PartSpec {
  geo: UnitGeometry
  color: string
  x: number
  y: number
  z: number
  w: number
  h: number
  d: number
  rx?: number
  ry?: number
  rz?: number
}

/**
 * The torso: a coat over a chest, a belt with a buckle, shoulder pads, a chest
 * strap and the satchel on the back. Every piece is a unit primitive — the
 * silhouette is built by stacking them, not by a single box.
 */
const TORSO: PartSpec[] = [
  // Coat body and chest.
  { geo: unitRock, color: NAVY, x: 0, y: 0.36, z: 0, w: 0.4, h: 0.52, d: 0.27 },
  { geo: unitBox, color: NAVY, x: 0, y: 0.2, z: 0, w: 0.46, h: 0.34, d: 0.3 },
  { geo: unitBox, color: BLACK, x: 0, y: 0.06, z: 0, w: 0.44, h: 0.1, d: 0.29 },
  // Belt + buckle.
  { geo: unitBox, color: BLACK, x: 0, y: 0.12, z: 0, w: 0.62, h: 0.18, d: 0.44 },
  { geo: unitBox, color: GOLD, x: 0, y: 0.15, z: 0.23, w: 0.17, h: 0.12, d: 0.04 },
  { geo: unitBox, color: NAVY, x: 0, y: 0.15, z: 0.25, w: 0.08, h: 0.06, d: 0.02 },
  // Shoulder pads.
  { geo: unitRock, color: NAVY, x: -0.24, y: 0.5, z: 0, w: 0.2, h: 0.16, d: 0.24 },
  { geo: unitRock, color: NAVY, x: 0.24, y: 0.5, z: 0, w: 0.2, h: 0.16, d: 0.24 },
  { geo: unitBox, color: GOLD, x: -0.24, y: 0.56, z: 0, w: 0.19, h: 0.03, d: 0.23 },
  { geo: unitBox, color: GOLD, x: 0.24, y: 0.56, z: 0, w: 0.19, h: 0.03, d: 0.23 },
  // Chest strap and emblem.
  { geo: unitBox, color: BLACK, x: 0, y: 0.42, z: 0.16, w: 0.1, h: 0.4, d: 0.04 },
  { geo: unitBox, color: GOLD, x: 0, y: 0.44, z: 0.27, w: 0.21, h: 0.21, d: 0.05, rz: 0.785 },
  { geo: unitBox, color: NAVY, x: 0, y: 0.44, z: 0.31, w: 0.125, h: 0.125, d: 0.04, rz: 0.785 },
  // Satchel on the back.
  { geo: unitBox, color: BLACK, x: 0, y: 0.3, z: -0.24, w: 0.3, h: 0.26, d: 0.14 },
  { geo: unitBox, color: GOLD, x: 0, y: 0.41, z: -0.24, w: 0.3, h: 0.05, d: 0.15 },
  { geo: unitBox, color: SCARLET, x: 0, y: 0.3, z: -0.31, w: 0.1, h: 0.1, d: 0.02 },
  // Collar.
  { geo: unitRod, color: SCARLET, x: 0, y: 0.73, z: 0, w: 0.44, h: 0.23, d: 0.4 },
]

/** The head: hood, hat, face and the scarf knot under the chin. */
const HEAD: PartSpec[] = [
  { geo: unitRock, color: BLACK, x: 0, y: 1.04, z: -0.06, w: 0.44, h: 0.47, d: 0.42 },
  { geo: unitRod, color: SCARLET, x: 0, y: 1.06, z: -0.06, w: 0.465, h: 0.125, d: 0.437 },
  { geo: unitRock, color: BLACK, x: 0, y: 1.52, z: 0.04, w: 0.19, h: 0.21, d: 0.19 },
  { geo: unitCone, color: BLACK, x: 0, y: 1.68, z: 0.04, w: 0.17, h: 0.16, d: 0.17 },
  { geo: unitRod, color: GOLD, x: 0, y: 1.39, z: 0.02, w: 0.14, h: 0.08, d: 0.14 },
  // Face plate and eyes.
  { geo: unitBox, color: BLACK, x: 0, y: 1.0, z: 0.16, w: 0.26, h: 0.2, d: 0.06 },
  { geo: unitBox, color: GOLD, x: -0.07, y: 1.02, z: 0.2, w: 0.05, h: 0.04, d: 0.02 },
  { geo: unitBox, color: GOLD, x: 0.07, y: 1.02, z: 0.2, w: 0.05, h: 0.04, d: 0.02 },
  // Scarf knot.
  { geo: unitRock, color: SCARLET, x: 0, y: 0.86, z: 0.19, w: 0.17, h: 0.15, d: 0.13 },
]

/** A list of static parts, emitted as one `<mesh>` per spec. */
function Parts(props: { parts: PartSpec[] }) {
  return (
    <>
      {props.parts.map((p) => (
        <mesh
          geometry={p.geo}
          fill={p.color}
          x={p.x}
          y={p.y}
          z={p.z}
          scaleX={p.w}
          scaleY={p.h}
          scaleZ={p.d}
          rotationX={p.rx ?? 0}
          rotationY={p.ry ?? 0}
          rotationZ={p.rz ?? 0}
        />
      ))}
    </>
  )
}

/**
 * The scarf: a chain of groups, each 0.22 further along local Z. Recursion
 * keeps the nesting declarative — segment `i` owns segment `i + 1`.
 */
function TailSegment(props: { index: number | (() => number) }) {
  // The compiler hands a computed attribute over as a getter, so a component
  // reads its props through `unref` — the same rule the primitives follow.
  const i = unref(props.index)
  if (i >= tail.length) return null
  const first = i === 0
  return (
    <group
      x={first ? -0.19 : 0}
      y={first ? 0.75 : 0}
      z={first ? 0.25 : 0.22}
      rotationX={tail[i].rotX}
      rotationY={tail[i].rotY}
    >
      <mesh
        geometry={unitBox}
        fill={i % 2 ? SCARF_ALT : SCARLET}
        z={0.11}
        scaleX={0.24 - i * 0.012}
        scaleY={0.055}
        scaleZ={0.245}
      />
      <TailSegment index={i + 1} />
    </group>
  )
}

/** One arm: shoulder → upper arm → forearm, hinged at the elbow. */
function Arm(props: { limb: Limb }) {
  const limb = props.limb
  return (
    <group x={limb.k * 0.385} y={0.56} z={0} rotationZ={limb.k * 0.23} rotationX={limb.armRot}>
      <mesh geometry={unitRock} fill={NAVY} y={-0.185} scaleX={0.18} scaleY={0.3} scaleZ={0.19} />
      <group y={-0.39} rotationX={1.22}>
        <mesh geometry={unitBox} fill={BLACK} y={-0.22} scaleX={0.215} scaleY={0.41} scaleZ={0.23} />
        <mesh geometry={unitBox} fill={GOLD} y={-0.26} scaleX={0.23} scaleY={0.065} scaleZ={0.24} />
        {/* Glove and thumb. */}
        <mesh geometry={unitBox} fill={BLACK} y={-0.45} scaleX={0.2} scaleY={0.15} scaleZ={0.22} />
        <mesh geometry={unitBox} fill={BLACK} x={limb.k * 0.1} y={-0.43} z={0.06} scaleX={0.06} scaleY={0.1} scaleZ={0.08} />
      </group>
    </group>
  )
}

/** One leg: hip → thigh → shin, hinged at the knee. */
function Leg(props: { limb: Limb }) {
  const limb = props.limb
  return (
    <group x={limb.k * 0.17} y={0} z={0} rotationX={limb.legRot}>
      <mesh geometry={unitRock} fill={NAVY} y={-0.23} scaleX={0.18} scaleY={0.33} scaleZ={0.196} />
      <group y={-0.46} rotationX={limb.kneeRot}>
        <mesh geometry={unitBox} fill={BLACK} y={-0.22} scaleX={0.22} scaleY={0.45} scaleZ={0.235} />
        <mesh geometry={unitBox} fill={SCARLET} y={-0.15} scaleX={0.23} scaleY={0.086} scaleZ={0.245} />
        {/* Boot: shaft, toe and a gold sole. */}
        <mesh geometry={unitBox} fill={BLACK} y={-0.44} z={-0.08} scaleX={0.245} scaleY={0.17} scaleZ={0.41} />
        <mesh geometry={unitBox} fill={BLACK} y={-0.46} z={0.14} scaleX={0.22} scaleY={0.11} scaleZ={0.12} />
        <mesh geometry={unitBox} fill={GOLD} y={-0.53} z={-0.08} scaleX={0.25} scaleY={0.04} scaleZ={0.42} />
      </group>
    </group>
  )
}

/** The courier: player transform → body transform → parts. */
export function Player() {
  return (
    <group x={playerX} y={0} z={playerZ} rotationY={playerYaw}>
      <group y={bodyY} rotationX={bodyRotX} rotationY={bodyRotY} rotationZ={bodyRotZ}>
        <Parts parts={TORSO} />
        <Parts parts={HEAD} />
        <TailSegment index={0} />
        {limbs.map((limb) => (
          <>
            <Arm limb={limb} />
            <Leg limb={limb} />
          </>
        ))}
      </group>
    </group>
  )
}

/** Push the simulation state into the player refs. */
export function updatePlayer(): void {
  const sv = G.s.value
  const xv = G.x.value
  const a = yaw(sv)
  playerX.value = path(sv) + xv * Math.cos(a)
  playerZ.value = -sv - xv * Math.sin(a)
  playerYaw.value = a

  const ph = G.phase.value
  bodyY.value = 1 + 0.078 * Math.abs(Math.sin(ph))
  bodyRotX.value = -0.21 + (G.dead.value ? 0.62 : 0)
  bodyRotY.value = 0.135 * Math.sin(ph)
  bodyRotZ.value = -0.16 * (G.lane.value * 2 - xv)

  for (const limb of limbs) {
    const p = limb.k * Math.sin(ph)
    limb.armRot.value = -0.54 - p * 0.9
    limb.legRot.value = 0.36 + p * 0.91
    limb.kneeRot.value = -0.28 - 0.98 * Math.max(0, limb.k * Math.cos(ph))
  }

  const t = G.time.value
  for (let i = 0; i < tail.length; i++) {
    tail[i].rotX.value = i ? 0.14 * Math.sin(t * 13 - i) : 0.18
    tail[i].rotY.value = i ? 0.1 * Math.cos(t * 8 - i) : -0.61
  }
}
