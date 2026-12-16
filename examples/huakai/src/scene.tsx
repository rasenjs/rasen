/**
 * The 3D scene — yard, board, marks, pots, gardener, petals and particles.
 *
 * Everything is a Rasen `<mesh>` under one `<canvas>` with an orthographic
 * camera. The board (flagstones + brick walls) is baked into two merged
 * geometries per level; the pots and the gardener are dynamic (the bloom morph
 * and the skinned rig write into their vertex buffers each frame).
 */

import { com, type Mountable } from '@rasenjs/core'
import { each, type CameraConfig, type BitmapSource } from '@rasenjs/gfx'
import type { Geo } from './geo'
import type { Models } from './models'
import type { Pot, Mark } from './pots'
import type { GardenerRig } from './rig'
import type { Particles } from './particles'
import type { View } from './actor'
import type { Level } from './game'
import type { EnvMesh } from './env'
import { createBlobTexture, BLOB_QUAD } from './blobs'
import { PETALS, PETAL_GEO, PETAL_FILL } from './petals'
import {
  DOT_PLANE, DOT_RING, DOT_DISC, DOT_END,
  ROUTE_PLANE_FILL, ROUTE_RING_FILL, PATH_DOT_FILL, PATH_END_FILL,
} from './dots'
import { createSpeckleTexture } from './speckle'

/** GLB colour textures are authored in sRGB — decode them on sample. */
const SRGB_TEXTURE = { srgb: true }

/** The original's world-space surface grain (flagstones 0.87, bricks 1.12, yard base 1.48). */
const SPECKLE = createSpeckleTexture()

/** The soft contact-shadow texture (radial gradient). */
const BLOB_TEXTURE = createBlobTexture()

export interface YardNode {
  name: string
  geo: Geo
  texture?: BitmapSource
  x: number
  y: number
  z: number
  sx: number
  sy: number
  sz: number
}

const YARD_OFFSETS: Record<string, number> = {
  Table: 0.34,
  Brocade: 0.34,
  Harvest: 1.92,
  Pump: -1.64,
  Chicks: 2.4,
  Plum: -3.28,
  Vegetables: -1.45,
}

/** Per-level yard layout: the 10 yard nodes repositioned around the board. */
export function buildYard(models: Models, level: Level): YardNode[] {
  const D = Math.max(level.cols, 8.5) / 9
  const Le = Math.max(1, level.rows / 6)
  const nodes: YardNode[] = []
  for (const prim of models.yard.primitives) {
    const node = models.yard.nodes[prim.node]
    const name = node.name ?? ''
    let wx = 0, wy = 0, wz = 0, wsx = 1, wsy = 1, wsz = 1
    if (name === 'Base' || name === 'Bank') {
      wsx = D
      wsz = Le
    } else if (name === 'Home') {
      wz = -3 * (Le - 1)
      wsx = Math.min(1.36, D)
    } else {
      const right = name === 'Harvest' || name === 'Vegetables'
      wx = (right ? 1 : -1) * 5.52 * (D - 1)
      wsz = Math.min(1.18, Le)
      wz = (YARD_OFFSETS[name] ?? 0) * (Le - wsz)
    }
    const np = node.translation
    const ns = node.scale
    nodes.push({
      name,
      geo: {
        vertices: prim.vertices,
        normals: prim.normals,
        colors: prim.vertexColors,
        uv: prim.uvs,
        indices: prim.indices,
      },
      texture: prim.material?.texture,
      x: wx + wsx * np[0],
      y: wy + wsy * np[1],
      z: wz + wsz * np[2],
      sx: wsx * ns[0],
      sy: wsy * ns[1],
      sz: wsz * ns[2],
    })
  }
  return nodes
}

/** A marker cell for the route / path dots. */
export interface DotMarker {
  cell: number
  x: number
  z: number
}

export interface SceneRefs {
  view: View
  pots: Pot[]
  marks: Mark[]
  rig: GardenerRig
  particles: Particles
  level: Level
  floorGeo: Geo
  wallGeo: Geo
  yard: YardNode[]
  env: EnvMesh[]
  camera: CameraConfig
}

export interface SceneProps {
  scene: () => SceneRefs
  width: () => number
  height: () => number
  /** Wall clock in seconds — drives the floating petals. */
  time: () => number
  /** Reduced motion — hides the floating petals. */
  reduced: () => boolean
  /** Reachable cells shown while the route toggle is on. */
  routeMarkers: () => DotMarker[]
  /** Path preview cells under the pointer / tap target. */
  pathMarkers: () => DotMarker[]
  /** The last cell of the path preview (gets the larger ring). */
  pathEnd: () => DotMarker | null
}

/** The 26 floating petals — one `<mesh>` each, driven by the clock. */
function FloatingPetals(props: {
  time: () => number
  level: () => Level
  visible: () => boolean
}) {
  const edge = (): number => (6.95 * Math.max(props.level().cols, 8.5)) / 9
  const front = (): number => 3.99 * Math.max(1, props.level().rows / 6)
  return (
    <>
      {PETALS.map((petal, i) => {
        const phase = (): number => (props.time() * 0.175 + petal.p) % 1
        const size = 0.024 + 0.024 * Math.sin(petal.x + 4)
        return (
          <mesh
            geometry={PETAL_GEO}
            fill={PETAL_FILL}
            visible={props.visible}
            x={() =>
              (i % 2 ? 1 : -1) * (edge() + 0.74 * petal.x - 0.33) +
              0.35 * Math.cos(petal.x + phase() * 7)
            }
            y={() => 3.4 * (1 - phase())}
            z={() => front() * petal.z - 0.7 + phase() * 1.23}
            rotationX={() => 8 * phase() + petal.x}
            rotationY={() => 6 * phase()}
            rotationZ={() => petal.x + phase() * 7}
            scaleX={size}
            scaleY={0.011}
            scaleZ={size * 1.45}
          />
        )
      })}
    </>
  )
}

/** Soft contact shadows under the gardener and the pots. */
function BlobShadows(props: { view: () => View; pots: () => Pot[] }) {
  return (
    <>
      <mesh
        geometry={BLOB_QUAD}
        texture={BLOB_TEXTURE}
        textureOptions={SRGB_TEXTURE}
        unlit
        depthWrite={false}
        x={() => props.view().actor.x - 0.04}
        y={0.026}
        z={() => props.view().actor.z}
        scaleX={0.792}
        scaleZ={0.52}
      />
      {each(props.pots, (pot) => (
        <mesh
          geometry={BLOB_QUAD}
          texture={BLOB_TEXTURE}
          textureOptions={SRGB_TEXTURE}
          unlit
          depthWrite={false}
          x={() => pot.view.x - 0.029 - pot.view.y * 0.28}
          y={0.025}
          z={() => pot.view.z - pot.view.y * 0.22}
          scaleX={() => 0.651 + pot.view.y * 0.361}
          scaleZ={() => (0.651 + pot.view.y * 0.361) * 0.86}
        />
      ))}
    </>
  )
}

/** Route markers — a yellow plane and a green ring on every reachable cell. */
function RouteDots(props: { markers: () => DotMarker[] }) {
  return (
    <>
      {each(props.markers, (m) => (
        <>
          <mesh
            geometry={DOT_PLANE}
            fill={ROUTE_PLANE_FILL}
            unlit
            depthWrite={false}
            opacity={0.32}
            x={m.x}
            y={0.023}
            z={m.z}
          />
          <mesh
            geometry={DOT_RING}
            fill={ROUTE_RING_FILL}
            unlit
            depthWrite={false}
            opacity={0.94}
            x={m.x}
            y={0.025}
            z={m.z}
          />
        </>
      ))}
    </>
  )
}

/** Path preview — a green disc per cell and a larger ring on the last one. */
function PathDots(props: { markers: () => DotMarker[]; end: () => DotMarker | null }) {
  return (
    <>
      {each(props.markers, (m) => (
        <mesh
          geometry={DOT_DISC}
          fill={PATH_DOT_FILL}
          unlit
          depthWrite={false}
          x={m.x}
          y={0.029}
          z={m.z}
        />
      ))}
      <mesh
        geometry={DOT_END}
        fill={PATH_END_FILL}
        unlit
        depthWrite={false}
        visible={() => !!props.end()}
        x={() => props.end()?.x ?? 0}
        y={0.03}
        z={() => props.end()?.z ?? 0}
      />
    </>
  )
}

export const Scene = com((props: SceneProps): Mountable<HTMLElement> => {
  const s = () => props.scene()
  // Bind the getter props to identifiers: the compiler wraps member
  // expressions in `() => …`, which would double-wrap a getter prop.
  const time = props.time
  const reduced = props.reduced
  const routeMarkers = props.routeMarkers
  const pathMarkers = props.pathMarkers
  const pathEnd = props.pathEnd

  return (
    <canvas
      id="garden"
      width={() => props.width()}
      height={() => props.height()}
      camera={() => s().camera}
      contextType="webgl2"
      contextOptions={{ antialias: true, alpha: false }}
      renderOptions={{
        clearColor: '#c9ce8d',
        continuousRender: true,
        colorSpace: 'srgb',
        // The original leaves three.js tone mapping at NoToneMapping — ACES
        // lifts midtones and desaturates, which read as "too bright".
        toneMapping: 'none',
        speckle: SPECKLE,
        // Matches the original's three.js rig, divided by π (three.js's Lambert
        // BRDF): sun 2.28 from (8,14,7.5), hemisphere 1.61 (#fff9f0/#ecf7ff),
        // plus the 0.48 fill from (-6,4,-3) folded into the ambient term.
        lighting: {
          ambient: [0.578, 0.569, 0.56],
          ground: [0.474, 0.497, 0.5125],
          sun: 0.7257,
          direction: [0.457, 0.8, 0.429],
        },
      }}
    >
      {/* Outer world — grass terrain, stream, trees, stones */}
      {each(
        () => s().env,
        (m) => (
          <mesh
            geometry={m.geo}
            vertexColors={m.geo.colors}
            castShadow={m.castShadow}
          />
        )
      )}

      {/* Yard — 10 nodes repositioned per level */}
      {each(
        () => s().yard,
        (node) => (
          <mesh
            geometry={node.geo}
            vertexColors={node.geo.colors}
            texture={node.texture}
            textureOptions={SRGB_TEXTURE}
            x={node.x}
            y={node.y}
            z={node.z}
            scaleX={node.sx}
            scaleY={node.sy}
            scaleZ={node.sz}
            speckle={node.name === 'Base' ? 1.48 : undefined}
            castShadow
          />
        )
      )}

      {/* Board — merged flagstones + brick walls */}
      <mesh
        geometry={() => s().floorGeo}
        vertexColors={() => s().floorGeo.colors}
        speckle={0.87}
      />
      <mesh
        geometry={() => s().wallGeo}
        vertexColors={() => s().wallGeo.colors}
        speckle={1.12}
        castShadow
      />

      {/* Goal marks */}
      {each(
        () => s().marks,
        (mark) => (
          <group
            x={mark.x}
            y={0.007}
            z={mark.z}
            scaleX={() => 0.865 * mark.scale}
            scaleY={1}
            scaleZ={() => 0.865 * mark.scale}
          >
            <mesh
              geometry={mark.targetGeo}
              vertexColors={mark.targetGeo.colors}
              visible={() => !mark.sealVisible}
            />
            <mesh
              geometry={mark.sealGeo}
              vertexColors={mark.sealGeo.colors}
              visible={() => mark.sealVisible}
            />
          </group>
        )
      )}

      {/* Pots */}
      {each(
        () => s().pots,
        (pot) => (
          <group
            x={() => pot.view.x}
            y={() => pot.view.y}
            z={() => pot.view.z}
            scaleX={0.82}
            scaleY={0.82}
            scaleZ={0.82}
          >
            <mesh
              geometry={() => pot.vesselGeo}
              vertexColors={() => pot.vesselGeo.colors}
              castShadow
            />
            <mesh
              geometry={() => pot.morphGeo}
              vertexColors={() => pot.morphGeo.colors}
              visible={() => pot.amount > 0 && pot.amount < 1}
              castShadow
            />
          </group>
        )
      )}

      {/* Gardener — skinned meshes */}
      <group
        x={() => s().view.actor.x}
        y={() => s().view.actor.y}
        z={() => s().view.actor.z}
        rotationY={() => s().view.actor.rotationY}
      >
        <mesh
          geometry={() => s().rig.colorGeo}
          vertexColors={() => s().rig.colorGeo.colors}
          castShadow
        />
        {each(
          () => s().rig.brocadeGeos,
          (geo, i) => (
            <mesh
              geometry={geo}
              texture={() => s().rig.brocadeTextures[i]}
              textureOptions={SRGB_TEXTURE}
              castShadow
            />
          )
        )}
      </group>

      {/* Floating petals — 26 small ellipsoids drifting in the wind */}
      <FloatingPetals
        time={time}
        level={() => s().level}
        visible={() => !reduced()}
      />

      {/* Blob shadows — soft contact shadows under the gardener and pots */}
      <BlobShadows view={() => s().view} pots={() => s().pots} />

      {/* Route / path markers */}
      <RouteDots markers={routeMarkers} />
      <PathDots markers={pathMarkers} end={pathEnd} />

      {/* Bloom particles */}
      <mesh
        geometry={() => s().particles.petalGeo}
        vertexColors={() => s().particles.petalGeo.colors}
        visible={() => s().particles.petalGeo.vertices.length > 0}
      />
      <mesh
        geometry={() => s().particles.sparkGeo}
        vertexColors={() => s().particles.sparkGeo.colors}
        unlit
        visible={() => s().particles.sparkGeo.vertices.length > 0}
      />
    </canvas>
  )
})
