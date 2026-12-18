/**
 * Temporary local harness for verifying GameScene before main.tsx is wired.
 * Not part of the deliverable.
 */

import { com, type Mountable } from '@rasenjs/core'
import { rafSchedule, runFrames } from '@rasenjs/animation'
import { mount } from '@rasenjs/dom'
import { ref, useReactiveRuntime } from '@rasenjs/reactive-signals'
import { PLAYER_DIMENSIONS, SUN_LIGHT } from './config'
import { chooseQuality } from './tools/quality'
import { createRandom } from './tools/random'
import { createEventBus } from './tools/events'
import {
  createNoiseTexture,
  NOISE_TEXTURE_OPTIONS,
  SKY_GEOMETRY,
  SKY_VERTEX,
  SKY_FRAGMENT,
  SKY_UNIFORMS,
  SKY_SAMPLERS,
  skyValues,
} from './sky'
import { surfaceEnv, getMaterial, bakeStats } from './materials/index.ts'
import { Post } from './post/component.tsx'
import { GameScene, gameCameraConfig, gameUpdate } from './scene.tsx'
import './fonts.css'
import './ui/ui.css'
import './diagnostics'

useReactiveRuntime()

const params = Object.fromEntries(new URLSearchParams(location.search))
const quality = chooseQuality(params.q || (params.shot ? 'test' : ''))
const rng = createRandom(+(params.seed || 4207))
const events = createEventBus()

const viewW = ref(window.innerWidth)
const viewH = ref(window.innerHeight)
const time = ref(0)
const playerPos = ref({ x: -32, y: 0, z: 6 })
const playerYaw = ref(Math.PI / 2)
const playerPitch = ref(0)
const cameraOverride = ref<{ pos: [number, number, number]; look: [number, number, number] } | null>(
  null
)
const fovOverride = ref<number | null>(params.fov ? +params.fov : null)
const exposure = ref(params.exposure ? +params.exposure : 1)

const NOISE = createNoiseTexture()

declare global {
  interface Window {
    __G: Record<string, unknown>
    __setShot: (shot: { cam?: string; fov?: number; exposure?: number }) => void
    __stats: () => Record<string, unknown>
  }
}

window.__G = {
  params,
  events,
  rng,
  time,
  quality,
  render: { exposure },
  materials: { getMaterial, bakeStats },
  camera: { fov: PLAYER_DIMENSIONS.fov },
  scene: { playerPos, playerYaw, playerPitch, cameraOverride, fovOverride, exposure },
}

window.__setShot = (shot) => {
  if (shot.cam) {
    const f = String(shot.cam).split(',').map(Number)
    cameraOverride.value = {
      pos: [f[0], f[1], f[2]],
      look: [f[3] ?? 0, f[4] ?? 1, f[5] ?? 0],
    }
  }
  if (shot.cam === '') cameraOverride.value = null
  if (shot.fov) fovOverride.value = +shot.fov
  if (shot.exposure) exposure.value = +shot.exposure
}

window.__stats = () => ({ fps: 0, state: 'title', quality: quality.name })

function cameraConfig() {
  const override = cameraOverride.value
  if (override) {
    return {
      x: override.pos[0],
      y: override.pos[1],
      z: override.pos[2],
      target: { x: override.look[0], y: override.look[1], z: override.look[2] },
      fov: ((fovOverride.value ?? PLAYER_DIMENSIONS.fov) * Math.PI) / 180,
      near: 0.08,
      far: 900,
    }
  }
  return gameCameraConfig()
}

const Scene = com((): Mountable<HTMLElement> => {
  const t = time
  return (
    <main id="game">
      <canvas
        id="view"
        width={() => viewW.value}
        height={() => viewH.value}
        camera={() => cameraConfig()}
        contextType="webgl2"
        contextOptions={{ antialias: false, alpha: false, depth: true, stencil: false }}
        renderOptions={{
          clearColor: '#0b0d0f',
          continuousRender: true,
          colorSpace: 'srgb',
          toneMapping: 'none',
          lighting: {
            ambient: [0.055, 0.085, 0.13],
            ground: [0.16, 0.22, 0.3],
            sun: SUN_LIGHT.intensity / Math.PI,
            direction: [SUN_LIGHT.dir.x, SUN_LIGHT.dir.y, SUN_LIGHT.dir.z],
          },
        }}
      >
        <material
          geometry={SKY_GEOMETRY}
          vertex={SKY_VERTEX}
          fragment={SKY_FRAGMENT}
          attributes={[{ name: 'a_position', components: 3 }]}
          uniforms={SKY_UNIFORMS}
          samplers={SKY_SAMPLERS}
          textures={[NOISE]}
          textureOptions={[NOISE_TEXTURE_OPTIONS]}
          values={() => skyValues(t.value, surfaceEnv.exposure, surfaceEnv.tonemap)}
          depthWrite={false}
          depthTest={true}
          cull="back"
          x={() => cameraConfig().x ?? 0}
          y={() => cameraConfig().y ?? 0}
          z={() => cameraConfig().z ?? 0}
        />
        <Post />
        <GameScene />
      </canvas>
    </main>
  )
})

runFrames(rafSchedule(), (dtMs) => {
  const dt = Math.min(dtMs / 1000, 0.05)
  time.value += dt
  gameUpdate(dt)
  surfaceEnv.exposure = exposure.value
  window.__frames++
  if (window.__frames === 2) window.__ready = true
})

const container = document.getElementById('app') ?? document.body
mount(Scene(), container)

window.addEventListener('resize', () => {
  viewW.value = window.innerWidth
  viewH.value = window.innerHeight
})
