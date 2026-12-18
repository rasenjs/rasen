/**
 * Saltline post-processing chain — the original's
 * `src/render/postprocessing.js` (`createPostprocessing`), rebuilt on Rasen's
 * gfx post pipeline.
 *
 * The renderer draws the scene into an HDR target; this pipeline runs the
 * original's passes in the same order: depth half → AO → volumetric → composite
 * → motion blur → bloom down/up + streak → auto exposure → grade → final
 * (FXAA + sharpen + grain). All tuning constants come from the original's
 * `TUNE` table.
 */

import type { BitmapSource, PostContext, PostFrameInfo, PostPipeline, PostTarget, PostTexture } from '@rasenjs/gfx'
import { Mat4x4f } from '@rasenjs/math'
import { SKY_COLORS, SUN_LIGHT } from '../config.ts'
import { surfaceEnv } from '../materials/index.ts'
import { createNoiseTexture } from '../sky.ts'
import * as shaders from './shaders.ts'
import { glsl, wgsl } from '../tools/shader-tags.ts'

/** The original's `TUNE` table (postprocessing.js). */
export const TUNE = {
  volSunScale: 0.85,
  volAmbient: 0.2,
  volSigma: 0.0034,
  volMaxDist: 170,
  volFarHaze: 0.42,
  volInteriorDust: 6,
  aoRadius: 0.9,
  aoIntensity: 1.6,
  aoStrength: 0.95,
  bloom: 0.065,
  bloomMix: 0.62,
  dirt: 0.1,
  streak: 0.03,
  streakThreshold: 2.2,
  flare: 0.16,
  key: 0.12,
  minExposure: 0.6,
  maxExposure: 2,
  adaptTau: 1.5,
  agxMix: 0.25,
  ca: 0.0013,
  vignette: 0.3,
  grain: 0.02,
  sharpen: 0.3,
  lookPower: 1.18,
  lookSat: 1.22,
} as const

/** Gameplay-driven grade parameters (the original's `render.post`). */
export interface PostParams {
  damage: number
  lowHealth: number
  ads: number
  flash: number
  fade: number
  saturation: number
}

/** Live gameplay-driven grade parameters updated by the game loop. */
export const postParams: PostParams = {
  damage: 0,
  lowHealth: 0,
  ads: 0,
  flash: 0,
  fade: 0,
  saturation: 1,
}

/** Quality knobs for the post chain (mirrors the quality preset). */
export interface PostQuality {
  name: string
  ao: boolean
  volSteps: number
  bloom: boolean
  motionBlur: boolean
}

/** Options for {@link createSaltlinePost}. */
export interface SaltlinePostOptions {
  /** Showcase / shot mode: auto exposure adapts at a fixed rate. */
  fast?: boolean
  quality?: PostQuality
  autoExposure?: boolean
}

interface Targets {
  scene: PostTarget
  motion: PostTarget
  ldr: PostTarget
  depthHalf: PostTarget
  aoA: PostTarget
  aoB: PostTarget
  volA: PostTarget
  volB: PostTarget
  down: PostTarget[]
  up: PostTarget[]
  streakA: PostTarget
  streakB: PostTarget
  adapt: [PostTarget, PostTarget]
  dirt: PostTarget
}

const BLOOM_LEVELS = 6
const IDENTITY = new Mat4x4f()

const DEBUG_SHADOW_WGSL = wgsl`
struct Uniforms {
  uInvVP: mat4x4<f32>,
  uShadowMatrix: mat4x4<f32>,
  uNear: f32,
  uFar: f32,
};
@group(0) @binding(0) var<uniform> u: Uniforms;
@group(0) @binding(1) var tShadow: texture_2d<f32>;
@group(0) @binding(2) var sShadow: sampler;
@group(0) @binding(3) var tDepth: texture_depth_2d;
@group(0) @binding(4) var sDepth: sampler;
@vertex fn vs(@builtin(vertex_index) i: u32) -> @builtin(position) vec4<f32> {
  var p = array<vec2<f32>, 3>(vec2<f32>(-1.0, -1.0), vec2<f32>(3.0, -1.0), vec2<f32>(-1.0, 3.0));
  return vec4<f32>(p[i], 0.0, 1.0);
}
fn flipUv(c: vec2<f32>) -> vec2<f32> { return vec2<f32>(c.x, 1.0 - c.y); }
@fragment fn fs(@builtin(position) pos: vec4<f32>) -> @location(0) vec4<f32> {
  let vUv = flipUv(pos.xy / vec2<f32>(textureDimensions(tDepth)));
  let d = textureSampleLevel(tDepth, sDepth, flipUv(vUv), 0);
  if (d >= 0.99999) { return vec4<f32>(0.0, 0.0, 1.0, 1.0); }
  var wp = u.uInvVP * vec4<f32>(vUv * 2.0 - vec2<f32>(1.0), d * 2.0 - 1.0, 1.0);
  wp /= wp.w;
  let sp = u.uShadowMatrix * wp;
  let uvz = sp.xyz / sp.w * 0.5 + vec3<f32>(0.5);
  let sd = textureSampleLevel(tShadow, sShadow, uvz.xy, 0.0).r;
  var lit = 1.0;
  if (uvz.x >= 0.0 && uvz.x <= 1.0 && uvz.y >= 0.0 && uvz.y <= 1.0) {
    lit = step(uvz.z - 0.001, sd);
  }
  return vec4<f32>(lit, uvz.z, sd, 1.0);
}
`

/** Resolve the post quality from `__G.quality`, overridden by URL flags (`?ao=0&vol=0&bloom=0&mb=1`). */
function readQuality(): PostQuality {
  const globals = (globalThis as { __G?: { quality?: Partial<PostQuality> } }).__G
  const preset = globals?.quality ?? {}
  const search =
    typeof location !== 'undefined'
      ? new URLSearchParams(location.search)
      : new URLSearchParams()
  return {
    name: preset.name ?? 'high',
    ao: search.get('ao') === '0' ? false : (preset.ao ?? true),
    volSteps: search.get('vol') === '0' ? 0 : (preset.volSteps ?? 10),
    bloom: search.get('bloom') === '0' ? false : (preset.bloom ?? true),
    motionBlur: search.get('mb') === '1' ? true : (preset.motionBlur ?? false),
  }
}

function clamp01(value: number): number {
  return value > 0 ? (value < 1 ? value : 1) : 0
}

/**
 * Create the Saltline post pipeline. The returned object is a gfx
 * `PostPipeline`: install it with `renderer.setPost(pipeline)` or pass it as
 * `renderOptions.post`.
 */
export interface SaltlinePost extends PostPipeline {
  /** Debug: read the 1x1 auto-exposure target (luminance, sun visibility). */
  readAdapt(): { lum: number; auto: number; sunVis: number } | null
  /** Update the post quality (menu changes and dynamic-resolution drops). */
  setQuality(quality: PostQuality): void
}

/** Column-major 4x4 multiply: `out = a * b` (reuses the destination storage). */
function multiplyInto(out: Mat4x4f, a: Mat4x4f, b: Mat4x4f): Mat4x4f {
  const outSource = out.source
  const aSource = a.source
  const bSource = b.source
  for (let col = 0; col < 4; col++) {
    for (let row = 0; row < 4; row++) {
      outSource[col * 4 + row] =
        aSource[row] * bSource[col * 4] +
        aSource[4 + row] * bSource[col * 4 + 1] +
        aSource[8 + row] * bSource[col * 4 + 2] +
        aSource[12 + row] * bSource[col * 4 + 3]
    }
  }
  return out
}

function invertInto(out: Mat4x4f, m: Mat4x4f): Mat4x4f {
  const a = m.source
  const a00 = a[0], a01 = a[1], a02 = a[2], a03 = a[3]
  const a10 = a[4], a11 = a[5], a12 = a[6], a13 = a[7]
  const a20 = a[8], a21 = a[9], a22 = a[10], a23 = a[11]
  const a30 = a[12], a31 = a[13], a32 = a[14], a33 = a[15]
  const b00 = a00 * a11 - a01 * a10
  const b01 = a00 * a12 - a02 * a10
  const b02 = a00 * a13 - a03 * a10
  const b03 = a01 * a12 - a02 * a11
  const b04 = a01 * a13 - a03 * a11
  const b05 = a02 * a13 - a03 * a12
  const b06 = a20 * a31 - a21 * a30
  const b07 = a20 * a32 - a22 * a30
  const b08 = a20 * a33 - a23 * a30
  const b09 = a21 * a32 - a22 * a31
  const b10 = a21 * a33 - a23 * a31
  const b11 = a22 * a33 - a23 * a32
  let det = b00 * b11 - b01 * b10 + b02 * b09 + b03 * b08 - b04 * b07 + b05 * b06
  const outSource = out.source
  if (Math.abs(det) < 0.0001) {
    outSource.set([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1])
    return out
  }
  det = 1.0 / det
  // Cofactor expansion of the inverse (column-major layout).
  outSource[0] = (a11 * b11 - a12 * b10 + a13 * b09) * det
  outSource[1] = (a02 * b10 - a01 * b11 - a03 * b09) * det
  outSource[2] = (a31 * b05 - a32 * b04 + a33 * b03) * det
  outSource[3] = (a22 * b04 - a21 * b05 - a23 * b03) * det
  outSource[4] = (a12 * b08 - a10 * b11 - a13 * b07) * det
  outSource[5] = (a00 * b11 - a02 * b08 + a03 * b07) * det
  outSource[6] = (a32 * b02 - a30 * b05 - a33 * b01) * det
  outSource[7] = (a20 * b05 - a22 * b02 + a23 * b01) * det
  outSource[8] = (a10 * b10 - a11 * b08 + a13 * b06) * det
  outSource[9] = (a01 * b08 - a00 * b10 - a03 * b06) * det
  outSource[10] = (a30 * b04 - a31 * b02 + a33 * b00) * det
  outSource[11] = (a21 * b02 - a20 * b04 - a23 * b00) * det
  outSource[12] = (a11 * b07 - a10 * b09 - a12 * b06) * det
  outSource[13] = (a00 * b09 - a01 * b07 + a02 * b06) * det
  outSource[14] = (a31 * b01 - a30 * b03 - a32 * b00) * det
  outSource[15] = (a20 * b03 - a21 * b01 + a22 * b00) * det
  return out
}

/** Create the Saltline post-processing pipeline (see module docs). */
export function createSaltlinePost(options: SaltlinePostOptions = {}): SaltlinePost {
  const fast = options.fast ?? true
  const quality: PostQuality = { ...(options.quality ?? readQuality()) }
  const autoExposure = options.autoExposure ?? true
  let aoTaps = quality.name === 'test' || quality.name === 'low' ? 8 : quality.name === 'ultra' ? 16 : 12
  let volSteps = Math.max(6, quality.volSteps | 0)
  let volOn = quality.volSteps > 0
  const debugShadow =
    typeof location !== 'undefined' && new URLSearchParams(location.search).get('debugshadow') === '1'

  let targets: Targets | null = null
  let lastContext: PostContext | null = null
  let noiseTexture: BitmapSource | null = null
  let adaptIndex = 0
  let frameCount = 0
  let dirtDone = false
  let hasPrevViewProj = false
  let time = 0
  const size = { w: 4, h: 4, hw: 2, hh: 2 }

  // Scratch matrices and per-pass uniform/texture objects, reused every frame
  // so the post chain does not allocate (and the gfx post context can reuse
  // its cached uniform/texture entry lists by object identity).
  const viewProj = new Mat4x4f()
  const invViewProj = new Mat4x4f()
  const camWorld = new Mat4x4f()
  const prevViewProj = new Mat4x4f()

  const definesAo = { AO_TAPS: aoTaps }
  const definesBlurAo = { BLUR_TOL: '0.04' }
  const definesVol = { VOL_STEPS: volSteps }
  const definesBlurVol = { BLUR_TOL: '0.30' }
  const definesGrade = { LOOK_POWER: TUNE.lookPower.toFixed(3), LOOK_SAT: TUNE.lookSat.toFixed(3) }

  const uDepthHalf = { uNear: 0, uFar: 0 }
  const uAo = {
    uTanHalf: [0, 0],
    uTexel: [0, 0],
    uRadius: TUNE.aoRadius,
    uIntensity: TUNE.aoIntensity,
    uAspect: 0,
  }
  const uBlur = { uDir: [0, 0] }
  const volSunRad = SUN_LIGHT.intensity * TUNE.volSunScale
  const volAmb = TUNE.volAmbient
  const uVol = {
    uShadowMatrix: IDENTITY as Mat4x4f,
    uCamWorld: camWorld,
    uCamPos: [0, 0, 0],
    uSunRad: [
      SUN_LIGHT.color[0] * volSunRad,
      SUN_LIGHT.color[1] * volSunRad,
      SUN_LIGHT.color[2] * volSunRad,
    ],
    uAmb: [SKY_COLORS.fog[0] * volAmb, SKY_COLORS.fog[1] * volAmb, SKY_COLORS.fog[2] * volAmb],
    uTanHalf: [0, 0],
    uHasShadow: 0,
    uMaxDist: TUNE.volMaxDist,
    uSigma: TUNE.volSigma,
    uFarZ: 0,
    uFarHaze: TUNE.volFarHaze,
    uFlicker: 0,
    uBoxDust: 0,
    uBoxMin: [1e6, 1e6, 1e6],
    uBoxMax: [-1e6, -1e6, -1e6],
    uSunDir: [SUN_LIGHT.dir.x, SUN_LIGHT.dir.y, SUN_LIGHT.dir.z],
    uZen: [...SKY_COLORS.zenith],
    uHor: [...SKY_COLORS.horizon],
    uHorAway: [...SKY_COLORS.horizonAway],
    uSunCol: [...SUN_LIGHT.color],
  }
  const uComposite = {
    uHalfRes: [0, 0],
    uNear: 0,
    uFar: 0,
    uAoOn: 0,
    uVolOn: 0,
    uAoStrength: TUNE.aoStrength,
    uExposure: 0,
    uKey: TUNE.key,
    uMinE: TUNE.minExposure,
    uMaxE: TUNE.maxExposure,
    uAuto: autoExposure ? 1 : 0,
  }
  const uMotion = {
    uInvViewProj: invViewProj,
    uPrevViewProj: prevViewProj,
    uShutter: 0,
    uRes: [0, 0],
  }
  const uDown = { uTexel: [0, 0], uFirst: 0 }
  const uUp = { uTexel: [0, 0], uMix: TUNE.bloomMix }
  const uStreak = {
    uDir: [0, 0],
    uThreshold: 0,
    uExposure: 0,
    uKey: TUNE.key,
    uMinE: TUNE.minExposure,
    uMaxE: TUNE.maxExposure,
    uAuto: autoExposure ? 1 : 0,
  }
  const uAdapt = { uSunUv: [0, 0], uSunOn: 0, uRate: 0, uVisRate: 0, uAspect: 0 }
  const uGrade = {
    uExposure: 0,
    uKey: TUNE.key,
    uMinE: TUNE.minExposure,
    uMaxE: TUNE.maxExposure,
    uAuto: autoExposure ? 1 : 0,
    uSunCol: [...SUN_LIGHT.color],
    uSunUv: [0, 0],
    uSunOn: 0,
    uTime: 0,
    uAspect: 0,
    uBloom: 0,
    uDirt: 0,
    uStreak: 0,
    uFlare: TUNE.flare,
    uCA: TUNE.ca,
    uVignette: TUNE.vignette,
    uDamage: 0,
    uLowHealth: 0,
    uAds: 0,
    uFlash: 0,
    uFade: 0,
    uSaturation: 1,
    uThunder: 0,
    uAgxMix: TUNE.agxMix,
  }
  const uFinal = { uTexel: [0, 0], uTime: 0, uGrain: TUNE.grain, uSharpen: TUNE.sharpen, uFxaa: 1 }

  let tex: {
    depthHalf: Record<string, PostTexture | null>
    ao: Record<string, PostTexture | null>
    blur: Record<string, PostTexture | null>
    vol: Record<string, PostTexture | null>
    composite: Record<string, PostTexture | null>
    motion: Record<string, PostTexture | null>
    down: Record<string, PostTexture | null>
    up: Record<string, PostTexture | null>
    streak: Record<string, PostTexture | null>
    adapt: Record<string, PostTexture | null>
    grade: Record<string, PostTexture | null>
    final: Record<string, PostTexture | null>
  } | null = null

  function setQuality(next: PostQuality): void {
    quality.name = next.name
    quality.ao = next.ao
    quality.volSteps = next.volSteps
    quality.bloom = next.bloom
    quality.motionBlur = next.motionBlur
    aoTaps = next.name === 'test' || next.name === 'low' ? 8 : next.name === 'ultra' ? 16 : 12
    volSteps = Math.max(6, next.volSteps | 0)
    volOn = next.volSteps > 0
    definesAo.AO_TAPS = aoTaps
    definesVol.VOL_STEPS = volSteps
  }

  function ensureTargets(ctx: PostContext): Targets {
    if (targets) return targets
    lastContext = ctx
    noiseTexture = createNoiseTexture()
    targets = {
      scene: ctx.createTarget({ format: 'rgba16f', filter: 'linear' }),
      motion: ctx.createTarget({ format: 'rgba16f', filter: 'linear' }),
      ldr: ctx.createTarget({ format: 'rgba8', filter: 'linear' }),
      depthHalf: ctx.createTarget({ format: 'r16f', filter: 'nearest' }),
      aoA: ctx.createTarget({ format: 'rgba8', filter: 'nearest' }),
      aoB: ctx.createTarget({ format: 'rgba8', filter: 'nearest' }),
      volA: ctx.createTarget({ format: 'rgba16f', filter: 'nearest' }),
      volB: ctx.createTarget({ format: 'rgba16f', filter: 'nearest' }),
      down: Array.from({ length: BLOOM_LEVELS }, () => ctx.createTarget({ format: 'rgba16f', filter: 'linear' })),
      up: Array.from({ length: BLOOM_LEVELS - 1 }, () => ctx.createTarget({ format: 'rgba16f', filter: 'linear' })),
      streakA: ctx.createTarget({ format: 'rgba16f', filter: 'linear' }),
      streakB: ctx.createTarget({ format: 'rgba16f', filter: 'linear' }),
      adapt: [
        ctx.createTarget({ format: 'rgba16f', filter: 'nearest', width: 1, height: 1 }),
        ctx.createTarget({ format: 'rgba16f', filter: 'nearest', width: 1, height: 1 }),
      ],
      dirt: ctx.createTarget({ format: 'rgba8', filter: 'linear', width: 512, height: 288 }),
    }
    tex = {
      depthHalf: { tDepth: ctx.sceneDepth },
      ao: { tDepthHalf: targets.depthHalf },
      blur: { tSrc: null, tDepthHalf: targets.depthHalf },
      vol: { tDepthHalf: targets.depthHalf, tShadow: null },
      composite: {
        tColor: ctx.sceneColor,
        tDepth: ctx.sceneDepth,
        tDepthHalf: targets.depthHalf,
        tAO: targets.aoA,
        tVol: targets.volA,
        tAdapt: targets.adapt[0],
      },
      motion: { tColor: targets.scene, tDepth: ctx.sceneDepth },
      down: { tSrc: targets.scene },
      up: { tLow: targets.down[0], tHigh: targets.down[0] },
      streak: { tSrc: targets.down[2], tAdapt: targets.adapt[0] },
      adapt: { tPrev: targets.adapt[0], tLum: targets.down[0], tDepth: ctx.sceneDepth },
      grade: {
        tScene: targets.scene,
        tBloom: targets.up[0],
        tBlur: targets.down[1],
        tStreak: targets.streakB,
        tDirt: targets.dirt,
        tAdapt: targets.adapt[0],
      },
      final: { tSrc: targets.ldr },
    }
    return targets
  }

  function resize(width: number, height: number): void {
    if (!targets) return
    const targetWidth = Math.max(8, width | 0)
    const targetHeight = Math.max(8, height | 0)
    size.w = targetWidth
    size.h = targetHeight
    size.hw = Math.max(4, Math.ceil(targetWidth / 2))
    size.hh = Math.max(4, Math.ceil(targetHeight / 2))
    targets.scene.resize(targetWidth, targetHeight)
    targets.motion.resize(targetWidth, targetHeight)
    targets.ldr.resize(targetWidth, targetHeight)
    for (const target of [targets.depthHalf, targets.aoA, targets.aoB, targets.volA, targets.volB]) {
      target.resize(size.hw, size.hh)
    }
    let bloomWidth = size.hw
    let bloomHeight = size.hh
    for (let level = 0; level < BLOOM_LEVELS; level++) {
      targets.down[level].resize(bloomWidth, bloomHeight)
      if (level < BLOOM_LEVELS - 1) targets.up[level].resize(bloomWidth, bloomHeight)
      bloomWidth = Math.max(2, bloomWidth >> 1)
      bloomHeight = Math.max(2, bloomHeight >> 1)
    }
    targets.streakA.resize(targets.down[2].width, targets.down[2].height)
    targets.streakB.resize(targets.down[2].width, targets.down[2].height)
    dirtDone = false
  }

  function render(ctx: PostContext, frame: PostFrameInfo): void {
    const renderTargets = ensureTargets(ctx)
    const textures = tex!
    if (size.w !== frame.width || size.h !== frame.height) resize(frame.width, frame.height)
    time += frame.dt

    const proj = frame.projectionMatrix.source
    const tanHalfX = 1 / proj[0]
    const tanHalfY = 1 / proj[5]
    const aspect = tanHalfX / tanHalfY
    const near = frame.near
    const far = frame.far
    const exposure = surfaceEnv.exposure

    if (debugShadow) {
      multiplyInto(viewProj, frame.projectionMatrix, frame.viewMatrix)
      invertInto(invViewProj, viewProj)
      ctx.drawPass({
        name: 'debugshadow',
        wgsl: DEBUG_SHADOW_WGSL,
        fragment: glsl`#version 300 es
precision highp float;
in vec2 vUv;
out vec4 fragColor;
uniform sampler2D tShadow, tDepth;
uniform mat4 uInvVP, uShadowMatrix;
uniform float uNear, uFar;
void main(){
  float d = texture(tDepth, vUv).r;
  if (d >= 0.99999) { fragColor = vec4(0.0, 0.0, 1.0, 1.0); return; }
  vec4 wp = uInvVP * vec4(vUv * 2.0 - 1.0, d * 2.0 - 1.0, 1.0); wp /= wp.w;
  vec4 sp = uShadowMatrix * wp;
  vec3 uvz = sp.xyz / sp.w * 0.5 + 0.5;
  float sd = texture(tShadow, uvz.xy).r;
  float lit = (uvz.x < 0.0 || uvz.x > 1.0 || uvz.y < 0.0 || uvz.y > 1.0) ? 1.0 : step(uvz.z - 0.001, sd);
  fragColor = vec4(lit, uvz.z, sd, 1.0);
}`,
        uniforms: { uInvVP: invViewProj, uShadowMatrix: frame.shadowMatrix ?? IDENTITY, uNear: near, uFar: far },
        textures: { tShadow: frame.shadowMap, tDepth: ctx.sceneDepth },
        target: null,
      })
      return
    }

    if (!dirtDone) {
      ctx.drawPass({
        name: 'dirt',
        fragment: shaders.DIRT_FRAGMENT,
        wgsl: shaders.DIRT_WGSL,
        uniforms: { uAspect: 16 / 9 },
        textures: { tNoise: ctx.createTexture(noiseTexture!, { wrapS: 0x2901, wrapT: 0x2901, minFilter: 0x2601, magFilter: 0x2601 }) },
        target: renderTargets.dirt,
      })
      dirtDone = true
    }

    uDepthHalf.uNear = near
    uDepthHalf.uFar = far
    ctx.drawPass({
      name: 'depthhalf',
      fragment: shaders.DEPTH_HALF_FRAGMENT,
      wgsl: shaders.DEPTH_HALF_WGSL,
      uniforms: uDepthHalf,
      textures: textures.depthHalf,
      target: renderTargets.depthHalf,
    })

    if (quality.ao) {
      uAo.uTanHalf[0] = tanHalfX
      uAo.uTanHalf[1] = tanHalfY
      uAo.uTexel[0] = 1 / size.hw
      uAo.uTexel[1] = 1 / size.hh
      uAo.uAspect = aspect
      ctx.drawPass({
        name: 'ao',
        fragment: shaders.AO_FRAGMENT,
        wgsl: shaders.AO_WGSL,
        defines: definesAo,
        uniforms: uAo,
        textures: textures.ao,
        target: renderTargets.aoA,
      })
      uBlur.uDir[0] = 1 / size.hw
      uBlur.uDir[1] = 0
      textures.blur.tSrc = renderTargets.aoA
      textures.blur.tDepthHalf = renderTargets.depthHalf
      ctx.drawPass({
        name: 'blur-ao-h',
        fragment: shaders.BLUR_FRAGMENT,
        wgsl: shaders.BLUR_WGSL,
        defines: definesBlurAo,
        uniforms: uBlur,
        textures: textures.blur,
        target: renderTargets.aoB,
      })
      uBlur.uDir[0] = 0
      uBlur.uDir[1] = 1 / size.hh
      textures.blur.tSrc = renderTargets.aoB
      ctx.drawPass({
        name: 'blur-ao-v',
        fragment: shaders.BLUR_FRAGMENT,
        wgsl: shaders.BLUR_WGSL,
        defines: definesBlurAo,
        uniforms: uBlur,
        textures: textures.blur,
        target: renderTargets.aoA,
      })
    }

    if (volOn) {
      const hasShadow = frame.shadowMap !== null && frame.shadowMatrix !== null
      invertInto(camWorld, frame.viewMatrix)
      uVol.uShadowMatrix = hasShadow ? frame.shadowMatrix! : IDENTITY
      uVol.uCamPos[0] = frame.cameraPosition[0]
      uVol.uCamPos[1] = frame.cameraPosition[1]
      uVol.uCamPos[2] = frame.cameraPosition[2]
      uVol.uTanHalf[0] = tanHalfX
      uVol.uTanHalf[1] = tanHalfY
      uVol.uHasShadow = hasShadow ? 1 : 0
      uVol.uFarZ = far
      textures.vol.tShadow = frame.shadowMap
      ctx.drawPass({
        name: 'vol',
        fragment: shaders.VOL_FRAGMENT,
        wgsl: shaders.VOL_WGSL,
        defines: definesVol,
        uniforms: uVol,
        textures: textures.vol,
        target: renderTargets.volA,
      })
      uBlur.uDir[0] = 1 / size.hw
      uBlur.uDir[1] = 0
      textures.blur.tSrc = renderTargets.volA
      ctx.drawPass({
        name: 'blur-vol-h',
        fragment: shaders.BLUR_FRAGMENT,
        wgsl: shaders.BLUR_WGSL,
        defines: definesBlurVol,
        uniforms: uBlur,
        textures: textures.blur,
        target: renderTargets.volB,
      })
      uBlur.uDir[0] = 0
      uBlur.uDir[1] = 1 / size.hh
      textures.blur.tSrc = renderTargets.volB
      ctx.drawPass({
        name: 'blur-vol-v',
        fragment: shaders.BLUR_FRAGMENT,
        wgsl: shaders.BLUR_WGSL,
        defines: definesBlurVol,
        uniforms: uBlur,
        textures: textures.blur,
        target: renderTargets.volA,
      })
    }

    uComposite.uHalfRes[0] = size.hw
    uComposite.uHalfRes[1] = size.hh
    uComposite.uNear = near
    uComposite.uFar = far
    uComposite.uAoOn = quality.ao ? 1 : 0
    uComposite.uVolOn = volOn ? 1 : 0
    uComposite.uExposure = exposure
    textures.composite.tAdapt = renderTargets.adapt[adaptIndex]
    ctx.drawPass({
      name: 'composite',
      fragment: shaders.COMPOSITE_FRAGMENT,
      wgsl: shaders.COMPOSITE_WGSL,
      uniforms: uComposite,
      textures: textures.composite,
      target: renderTargets.scene,
    })

    let colorTarget: PostTarget = renderTargets.scene
    multiplyInto(viewProj, frame.projectionMatrix, frame.viewMatrix)
    if (quality.motionBlur && hasPrevViewProj && frame.dt > 0) {
      invertInto(invViewProj, viewProj)
      uMotion.uShutter = Math.min(0.5, 1 / 190 / Math.max(frame.dt, 0.001))
      uMotion.uRes[0] = size.w
      uMotion.uRes[1] = size.h
      textures.motion.tColor = colorTarget
      ctx.drawPass({
        name: 'motion',
        fragment: shaders.MOTION_FRAGMENT,
        wgsl: shaders.MOTION_WGSL,
        uniforms: uMotion,
        textures: textures.motion,
        target: renderTargets.motion,
      })
      colorTarget = renderTargets.motion
    }
    prevViewProj.source.set(viewProj.source)
    hasPrevViewProj = true

    if (quality.bloom) {
      let source: PostTarget = colorTarget
      let bloomWidth = size.w
      let bloomHeight = size.h
      for (let level = 0; level < BLOOM_LEVELS; level++) {
        uDown.uTexel[0] = 1 / bloomWidth
        uDown.uTexel[1] = 1 / bloomHeight
        uDown.uFirst = level === 0 ? 1 : 0
        textures.down.tSrc = source
        ctx.drawPass({
          name: 'down',
          fragment: shaders.DOWN_FRAGMENT,
          wgsl: shaders.DOWN_WGSL,
          uniforms: uDown,
          textures: textures.down,
          target: renderTargets.down[level],
        })
        source = renderTargets.down[level]
        bloomWidth = renderTargets.down[level].width
        bloomHeight = renderTargets.down[level].height
      }
      let low: PostTarget = renderTargets.down[BLOOM_LEVELS - 1]
      for (let level = BLOOM_LEVELS - 2; level >= 0; level--) {
        uUp.uTexel[0] = 1 / low.width
        uUp.uTexel[1] = 1 / low.height
        textures.up.tLow = low
        textures.up.tHigh = renderTargets.down[level]
        ctx.drawPass({
          name: 'up',
          fragment: shaders.UP_FRAGMENT,
          wgsl: shaders.UP_WGSL,
          uniforms: uUp,
          textures: textures.up,
          target: renderTargets.up[level],
        })
        low = renderTargets.up[level]
      }
      const streakTexel = 1 / renderTargets.streakA.width
      uStreak.uExposure = exposure
      uStreak.uDir[0] = streakTexel * 1.5
      uStreak.uDir[1] = 0
      uStreak.uThreshold = TUNE.streakThreshold
      textures.streak.tSrc = renderTargets.down[2]
      textures.streak.tAdapt = renderTargets.adapt[adaptIndex]
      ctx.drawPass({
        name: 'streak-a',
        fragment: shaders.STREAK_FRAGMENT,
        wgsl: shaders.STREAK_WGSL,
        uniforms: uStreak,
        textures: textures.streak,
        target: renderTargets.streakA,
      })
      uStreak.uDir[0] = streakTexel * 5
      uStreak.uThreshold = 0
      textures.streak.tSrc = renderTargets.streakA
      ctx.drawPass({
        name: 'streak-b',
        fragment: shaders.STREAK_FRAGMENT,
        wgsl: shaders.STREAK_WGSL,
        uniforms: uStreak,
        textures: textures.streak,
        target: renderTargets.streakB,
      })
    }

    // Sun screen position + visibility (the original's `ne` / `Xe`).
    const camPos = frame.cameraPosition
    const viewProjSource = viewProj.source
    // Project a point 500 m along the sun direction from the camera.
    const sunWorldX = camPos[0] + SUN_LIGHT.dir.x * 500
    const sunWorldY = camPos[1] + SUN_LIGHT.dir.y * 500
    const sunWorldZ = camPos[2] + SUN_LIGHT.dir.z * 500
    const clipX =
      viewProjSource[0] * sunWorldX +
      viewProjSource[4] * sunWorldY +
      viewProjSource[8] * sunWorldZ +
      viewProjSource[12]
    const clipY =
      viewProjSource[1] * sunWorldX +
      viewProjSource[5] * sunWorldY +
      viewProjSource[9] * sunWorldZ +
      viewProjSource[13]
    const clipW =
      viewProjSource[3] * sunWorldX +
      viewProjSource[7] * sunWorldY +
      viewProjSource[11] * sunWorldZ +
      viewProjSource[15]
    const ndcX = clipX / clipW
    const ndcY = clipY / clipW
    const sunUvX = ndcX * 0.5 + 0.5
    const sunUvY = ndcY * 0.5 + 0.5
    const viewSource = frame.viewMatrix.source
    const forwardX = -viewSource[2]
    const forwardY = -viewSource[6]
    const forwardZ = -viewSource[10]
    const facing = forwardX * SUN_LIGHT.dir.x + forwardY * SUN_LIGHT.dir.y + forwardZ * SUN_LIGHT.dir.z > 0.05
    const edge = Math.max(Math.abs(ndcX), Math.abs(ndcY))
    const sunOn = facing ? 1 - Math.min(1, Math.max(0, (edge - 1) / 0.3)) : 0

    const adaptFast = frameCount < 2 || fast
    const rate = adaptFast ? (frameCount < 2 ? 1 : 0.6) : 1 - Math.exp(-frame.dt / TUNE.adaptTau)
    const visRate = adaptFast ? 1 : 1 - Math.exp(-frame.dt / 0.12)
    uAdapt.uSunUv[0] = sunUvX
    uAdapt.uSunUv[1] = sunUvY
    uAdapt.uSunOn = sunOn
    uAdapt.uRate = rate
    uAdapt.uVisRate = visRate
    uAdapt.uAspect = aspect
    textures.adapt.tPrev = renderTargets.adapt[adaptIndex]
    textures.adapt.tLum = quality.bloom ? renderTargets.down[BLOOM_LEVELS - 1] : colorTarget
    ctx.drawPass({
      name: 'adapt',
      fragment: shaders.ADAPT_FRAGMENT,
      wgsl: shaders.ADAPT_WGSL,
      uniforms: uAdapt,
      textures: textures.adapt,
      target: renderTargets.adapt[1 - adaptIndex],
    })
    adaptIndex = 1 - adaptIndex
    frameCount++

    uGrade.uExposure = exposure
    uGrade.uSunUv[0] = sunUvX
    uGrade.uSunUv[1] = sunUvY
    uGrade.uSunOn = sunOn
    uGrade.uTime = time
    uGrade.uAspect = aspect
    uGrade.uBloom = quality.bloom ? TUNE.bloom : 0
    uGrade.uDirt = quality.bloom ? TUNE.dirt : 0
    uGrade.uStreak = quality.bloom ? TUNE.streak : 0
    uGrade.uDamage = clamp01(postParams.damage)
    uGrade.uLowHealth = clamp01(postParams.lowHealth)
    uGrade.uAds = clamp01(postParams.ads)
    uGrade.uFlash = clamp01(postParams.flash)
    uGrade.uFade = clamp01(postParams.fade)
    uGrade.uSaturation = Number.isFinite(postParams.saturation) ? postParams.saturation : 1
    textures.grade.tScene = colorTarget
    textures.grade.tAdapt = renderTargets.adapt[adaptIndex]
    ctx.drawPass({
      name: 'grade',
      fragment: shaders.GRADE_FRAGMENT,
      wgsl: shaders.GRADE_WGSL,
      defines: definesGrade,
      uniforms: uGrade,
      textures: textures.grade,
      target: renderTargets.ldr,
    })

    uFinal.uTexel[0] = 1 / size.w
    uFinal.uTexel[1] = 1 / size.h
    uFinal.uTime = time
    ctx.drawPass({
      name: 'final',
      fragment: shaders.FINAL_FRAGMENT,
      wgsl: shaders.FINAL_WGSL,
      uniforms: uFinal,
      textures: textures.final,
      target: null,
    })
  }

  function dispose(): void {
    if (!targets) return
    const allTargets: PostTarget[] = [
      targets.scene,
      targets.motion,
      targets.ldr,
      targets.depthHalf,
      targets.aoA,
      targets.aoB,
      targets.volA,
      targets.volB,
      targets.streakA,
      targets.streakB,
      targets.dirt,
      ...targets.down,
      ...targets.up,
      ...targets.adapt,
    ]
    for (const target of allTargets) target.dispose()
    targets = null
  }

  /** Debug: read the 1x1 auto-exposure target (luminance, sun visibility). */
  function readAdapt(): { lum: number; auto: number; sunVis: number } | null {
    if (!targets || !lastContext) return null
    const pixel = lastContext.readPixel(targets.adapt[adaptIndex], 0, 0)
    if (!pixel) return null
    const lum = pixel[0]
    const auto = Math.min(TUNE.maxExposure, Math.max(TUNE.minExposure, Math.pow(TUNE.key / Math.max(lum, 1e-4), 0.85)))
    return { lum: +lum.toFixed(4), auto: +auto.toFixed(3), sunVis: +pixel[1].toFixed(2) }
  }

  return { render, resize, dispose, readAdapt, setQuality }
}
