/**
 * Root app shell — `<Scene>` owns the reactive `<canvas>` (camera, sky
 * material, post chain and the showcase/game screen switch) and `<App>`
 * mounts it into `#game`.
 */

import { com, type Mountable } from '@rasenjs/core'
import { SUN_LIGHT } from './config.ts'
import {
  backend,
  cameraConfig,
  NOISE,
  params,
  SHOWCASE_GROUND,
  showcase,
  showcaseGroundPlane,
  time,
  viewH,
  viewW,
} from './state.ts'
import {
  NOISE_TEXTURE_OPTIONS,
  SKY_FRAGMENT,
  SKY_GEOMETRY,
  SKY_SAMPLERS,
  SKY_UNIFORMS,
  SKY_VERTEX,
  SKY_WGSL,
  skyValues,
} from './sky.ts'
import { surfaceEnv, Surface } from './materials/index.ts'
import { Post } from './post/component.tsx'
import { GameScene } from './scene.tsx'

const Scene = com((): Mountable<HTMLElement> => {
  const t = time
  return (
    <canvas
      id="view"
      width={() => viewW.value}
      height={() => viewH.value}
      camera={() => cameraConfig()}
      contextType={backend.contextType === 'webgpu' ? 'webgpu' : 'webgl2'}
      webgpuDevice={backend.webgpuDevice ?? undefined}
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
        wgsl={{ module: SKY_WGSL }}
        attributes={[{ name: 'a_position', components: 3 }]}
        uniforms={SKY_UNIFORMS}
        samplers={SKY_SAMPLERS}
        textures={[NOISE]}
        textureOptions={[NOISE_TEXTURE_OPTIONS]}
        values={() => skyValues(t.value, surfaceEnv.exposure, surfaceEnv.tonemap)}
        depthWrite={false}
        depthTest={true}
        cull="back"
        reflectionHidden={false}
        x={() => cameraConfig().x ?? 0}
        y={() => cameraConfig().y ?? 0}
        z={() => cameraConfig().z ?? 0}
      />
      <Post />
      {showcase ? (
        <>
          {params.noground || !showcaseGroundPlane ? null : <Surface material={params.gmat || "concrete"} geometry={SHOWCASE_GROUND} castShadow={false} />}
          {showcase.Scene()}
        </>
      ) : (
        <GameScene />
      )}
    </canvas>
  )
})

export const App = com((): Mountable<HTMLElement> => {
  return (
    <main id="game">
      <Scene />
    </main>
  )
})
