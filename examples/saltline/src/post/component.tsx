/**
 * `<Post>` — installs the Saltline post-processing chain on the canvas'
 * renderer when mounted and hands the output transfer to the chain.
 *
 * The renderer's post pipeline is opt-in (`renderOptions.post` or
 * `renderer.setPost`). This component is the showcase-level opt-in: it mounts
 * inside the scene tree, so it can reach the renderer through its parent node
 * without touching the shared `main.tsx` canvas options.
 */

import { com, type Mountable } from '@rasenjs/core'
import type { GfxNode, WebGLRenderer } from '@rasenjs/gfx'
import type { QualityPreset } from '../config.ts'
import { surfaceEnv } from '../materials/index.ts'
import { updateGroundQuality } from '../port/ground-assets.ts'
import { installGroundReflection } from '../port/reflection.ts'
import { createSaltlinePost } from './index.ts'
import { computeSunShadowMatrix } from './shadows.ts'

/** Global hook (`__saltlineRender`) used by the settings UI to update quality. */
interface RenderHook {
  setQuality(preset: QualityPreset): void
}

/** `<Post>` — installs the Saltline post pipeline and ground reflection on the renderer. */
export const Post = com((): Mountable<GfxNode> => {
  return (parent: GfxNode) => {
    const renderer = parent.renderer as WebGLRenderer
    if (typeof renderer.setPost !== 'function') return () => {}
    // Planar reflection runs as a renderer pre-pass, independent of the post
    // chain (the original's `?post=0` fallback still reflects).
    const disposeReflection = installGroundReflection(renderer)
    const search = typeof location !== 'undefined' ? new URLSearchParams(location.search) : new URLSearchParams()
    const params = (globalThis as { __G?: { params?: Record<string, string | undefined> } }).__G?.params
    // The original's `fast` flag: showcase / shot modes adapt exposure at a
    // fixed rate instead of the time-based gameplay curve.
    const fastMode = !!(params ? params.shot || params.show : search.get('shot') || search.get('show'))
    // Directional sun shadows: material draws that opt in (`castShadow`) feed
    // the shadow pass, and the volumetric post pass samples the same map.
    // Shadows stay on even with `?post=0` (the original's forward fallback).
    renderer.enableShadows(computeSunShadowMatrix())
    const quality = (globalThis as { __G?: { quality?: { shadow?: number; name?: string } } }).__G?.quality
    if (quality?.shadow) renderer.setShadowMapSize(quality.shadow)
    renderer.setShadowUpdateEveryFrame(quality?.name === 'ultra' || !!params?.shot)

    let pipeline: ReturnType<typeof createSaltlinePost> | null = null
    const renderHook: RenderHook = {
      setQuality(preset: QualityPreset) {
        renderer.setShadowMapSize(preset.shadow)
        renderer.setShadowUpdateEveryFrame(preset.name === 'ultra' || !!params?.shot)
        pipeline?.setQuality(preset)
        updateGroundQuality(preset)
      },
    }
    ;(globalThis as { __saltlineRender?: RenderHook }).__saltlineRender = renderHook

    // `?post=0` keeps the original's forward-rendering fallback.
    if (search.get('post') === '0') {
      return () => {
        disposeReflection()
        renderer.enableShadows(null)
        if ((globalThis as { __saltlineRender?: RenderHook }).__saltlineRender === renderHook) {
          delete (globalThis as { __saltlineRender?: RenderHook }).__saltlineRender
        }
      }
    }
    pipeline = createSaltlinePost({ fast: fastMode })
    renderer.setPost(pipeline)
    ;(globalThis as { __saltlinePost?: unknown }).__saltlinePost = pipeline
    // The post chain owns exposure, tone mapping and the sRGB transfer; the
    // surface shader must emit linear HDR so the sky and surfaces agree.
    const previousTonemap = surfaceEnv.tonemap
    surfaceEnv.tonemap = 0
    return () => {
      disposeReflection()
      renderer.enableShadows(null)
      renderer.setPost(null)
      surfaceEnv.tonemap = previousTonemap
      if ((globalThis as { __saltlineRender?: RenderHook }).__saltlineRender === renderHook) {
        delete (globalThis as { __saltlineRender?: RenderHook }).__saltlineRender
      }
    }
  }
})
