/**
 * Planar reflection for the wet apron — the original's `zb` in
 * `src/world/ground/asphalt.js`.
 *
 * Renders the scene from a camera mirrored across the y = 0 plane into a
 * mipmapped HDR target, then the apron shader samples it with a roughness-
 * driven LOD. The pass runs as a renderer pre-pass (after the world pass and
 * before the main material pass) so the apron's uniforms see the fresh target.
 */

import { Mat4x4f } from '@rasenjs/math'
import type {
  MaterialDraw,
  PostTarget,
  PostTargetOptions,
  PostTextureHandle,
  PrePassCallback,
} from '@rasenjs/gfx'
import { surfaceEnv } from '../materials/index.ts'
import { getGroundAssets } from './ground-assets.ts'

/** Shared state of the planar ground-reflection pre-pass. */
export interface GroundReflection {
  /** Master toggle; when false the pre-pass leaves the previous target untouched. */
  enabled: boolean
  /** True when the latest pre-pass wrote a reflection target this frame. */
  active: boolean
  /** Reflected scene color (mipmapped HDR), or null before the first pass. */
  texture: PostTextureHandle | null
  /** World -> reflection UV/depth matrix (bias * projection * mirror view). */
  matrix: Mat4x4f
  /** Half-resolution scale factors derived from the main projection. */
  scale: [number, number]
  /** Roughness-driven mip LOD bias, `log2(height / 270)`. */
  lod: number
}

/** Singleton reflection state read by the apron shader uniforms. */
export const groundReflection: GroundReflection = {
  enabled: true,
  active: false,
  texture: null,
  matrix: new Mat4x4f(),
  scale: [0.5, 0.5],
  lod: 0,
}

// Maps clip space [-1, 1] to texture space [0, 1] for all three axes.
const BIAS = new Mat4x4f([
  0.5, 0, 0, 0,
  0, 0.5, 0, 0,
  0, 0, 0.5, 0,
  0.5, 0.5, 0.5, 1,
])

/** Column-major 4x4 multiply: `out = a * b` (no allocations). */
function multiplyInto(out: Mat4x4f, a: Mat4x4f, b: Mat4x4f): void {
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
}

/** Invert a column-major 4x4 matrix into `out` (identity if singular). */
function invertInto(out: Mat4x4f, m: Mat4x4f): void {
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
    return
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
}

/** Column-major look-at matrix written into `out` (eye, target, up). */
function lookAtInto(
  out: Mat4x4f,
  ex: number, ey: number, ez: number,
  tx: number, ty: number, tz: number,
  ux: number, uy: number, uz: number
): void {
  let zx = ex - tx
  let zy = ey - ty
  let zz = ez - tz
  let len = Math.hypot(zx, zy, zz) || 1
  zx /= len
  zy /= len
  zz /= len
  let xx = uy * zz - uz * zy
  let xy = uz * zx - ux * zz
  let xz = ux * zy - uy * zx
  len = Math.hypot(xx, xy, xz) || 1
  xx /= len
  xy /= len
  xz /= len
  const yx = zy * xz - zz * xy
  const yy = zz * xx - zx * xz
  const yz = zx * xy - zy * xx
  const outSource = out.source
  outSource[0] = xx
  outSource[1] = yx
  outSource[2] = zx
  outSource[3] = 0
  outSource[4] = xy
  outSource[5] = yy
  outSource[6] = zy
  outSource[7] = 0
  outSource[8] = xz
  outSource[9] = yz
  outSource[10] = zz
  outSource[11] = 0
  outSource[12] = -(xx * ex + xy * ey + xz * ez)
  outSource[13] = -(yx * ex + yy * ey + yz * ez)
  outSource[14] = -(zx * ex + zy * ey + zz * ez)
  outSource[15] = 1
}

/** The renderer surface the planar reflection needs — identical on both backends. */
interface ReflectionRenderer {
  getDrawingBufferSize(): [number, number]
  setPrePass(callback: PrePassCallback | null): void
  createPostTarget(options?: PostTargetOptions): PostTarget
  generateMipmap(target: PostTarget): void
  renderMaterialDrawsTo(
    draws: readonly MaterialDraw[],
    view: Mat4x4f,
    projection: Mat4x4f,
    target: PostTarget | null,
    width: number,
    height: number,
  ): void
}

/**
 * Install the planar-reflection pre-pass on the renderer. Returns a disposer
 * that clears the callback and frees the target.
 */
export function installGroundReflection(renderer: ReflectionRenderer): () => void {
  let target: PostTarget | null = null
  const world = new Mat4x4f()
  const mirrorView = new Mat4x4f()
  const mirrorProj = new Mat4x4f()
  const biasProj = new Mat4x4f()
  const reflMatrix = new Mat4x4f()
  const filteredDraws: MaterialDraw[] = []
  let frame = 0

  const prePass = (draws: readonly MaterialDraw[], view: Mat4x4f, projection: Mat4x4f): void => {
    if (!groundReflection.enabled) {
      groundReflection.active = false
      return
    }
    let hasReflectionSource = false
    for (let i = 0; i < draws.length; i++) {
      if (draws[i].reflectionSource === true) {
        hasReflectionSource = true
        break
      }
    }
    if (!hasReflectionSource) {
      groundReflection.active = false
      return
    }
    const planar = getGroundAssets().quality.planar
    if (planar <= 0) {
      groundReflection.active = false
      return
    }

    // Recover camera world position from the inverse of the view matrix (translation row).
    const viewSource = view.source
    const camX = -(viewSource[0] * viewSource[12] + viewSource[1] * viewSource[13] + viewSource[2] * viewSource[14])
    const camY = -(viewSource[4] * viewSource[12] + viewSource[5] * viewSource[13] + viewSource[6] * viewSource[14])
    const camZ = -(viewSource[8] * viewSource[12] + viewSource[9] * viewSource[13] + viewSource[10] * viewSource[14])
    if (camY < 0.03) {
      groundReflection.active = false
      return
    }

    // Update every other frame; the previous target and matrix are reused on
    // skipped frames (one frame of lag in the puddle reflection).
    if ((frame++ & 1) === 1 && groundReflection.active && target) return

    // Mirror the camera across the y = 0 plane (the original's `zb`).
    invertInto(world, view)
    const worldSource = world.source
    const fwdX = -worldSource[8]
    const fwdY = -worldSource[9]
    const fwdZ = -worldSource[10]
    const upX = worldSource[4]
    const upY = worldSource[5]
    const upZ = worldSource[6]
    lookAtInto(
      mirrorView,
      camX, -camY, camZ,
      camX + fwdX, -camY - fwdY, camZ + fwdZ,
      upX, -upY, upZ
    )
    mirrorProj.source.set(projection.source)

    // Reflection matrix uses the unmodified projection (the original computes
    // it before the oblique near-plane clip).
    multiplyInto(biasProj, BIAS, mirrorProj)
    multiplyInto(reflMatrix, biasProj, mirrorView)

    // Oblique near-plane clip at y = -0.01 (Lengyel), matching the original.
    const projectionSource = mirrorProj.source
    const mirrorViewSource = mirrorView.source
    const planePointX = mirrorViewSource[4] * -0.01 + mirrorViewSource[12]
    const planePointY = mirrorViewSource[5] * -0.01 + mirrorViewSource[13]
    const planePointZ = mirrorViewSource[6] * -0.01 + mirrorViewSource[14]
    let planeNx = mirrorViewSource[4]
    let planeNy = mirrorViewSource[5]
    let planeNz = mirrorViewSource[6]
    const normalLength = Math.hypot(planeNx, planeNy, planeNz) || 1
    planeNx /= normalLength
    planeNy /= normalLength
    planeNz /= normalLength
    const planeConstant = -(planePointX * planeNx + planePointY * planeNy + planePointZ * planeNz)
    // Lengyel's clipped projection: replace the third column with the clip plane.
    const clipU0 = planeNx
    const clipU1 = planeNy
    const clipU2 = planeNz
    const clipU3 = planeConstant
    const clipH0 = (Math.sign(clipU0) + projectionSource[8]) / projectionSource[0]
    const clipH1 = (Math.sign(clipU1) + projectionSource[9]) / projectionSource[5]
    const clipH2 = -1
    const clipH3 = (1 + projectionSource[10]) / projectionSource[14]
    const clipDot = clipU0 * clipH0 + clipU1 * clipH1 + clipU2 * clipH2 + clipU3 * clipH3
    const clipScale = 2 / clipDot
    projectionSource[2] = clipU0 * clipScale
    projectionSource[6] = clipU1 * clipScale
    projectionSource[10] = clipU2 * clipScale + 1
    projectionSource[14] = clipU3 * clipScale

    const [resW, resH] = renderer.getDrawingBufferSize()
    const width = Math.max(64, Math.round((resW * planar) / 16) * 16)
    const height = Math.max(32, Math.round((resH * planar) / 8) * 8)
    if (!target) {
      target = renderer.createPostTarget({ width, height, format: 'rgba16f', filter: 'linear', mipmaps: true })
    } else if (target.width !== width || target.height !== height) {
      target.resize(width, height)
    }

    filteredDraws.length = 0
    for (let i = 0; i < draws.length; i++) {
      const draw = draws[i]
      // Skip geometry the reflection pass should not see (e.g. the apron itself).
      if (!draw.reflectionHidden) filteredDraws.push(draw)
    }
    const prevTonemap = surfaceEnv.tonemap
    surfaceEnv.tonemap = 0
    try {
      renderer.renderMaterialDrawsTo(
        filteredDraws,
        mirrorView,
        mirrorProj,
        target,
        width,
        height,
      )
    } finally {
      surfaceEnv.tonemap = prevTonemap
    }

    renderer.generateMipmap(target)

    groundReflection.texture = target.texture
    groundReflection.matrix.source.set(reflMatrix.source)
    groundReflection.scale[0] = projection.source[0] * 0.5
    groundReflection.scale[1] = projection.source[5] * 0.5
    groundReflection.lod = Math.log2(Math.max(height, 1) / 270)
    groundReflection.active = true
  }

  renderer.setPrePass(prePass)
  return () => {
    renderer.setPrePass(null)
    target?.dispose()
    target = null
    groundReflection.active = false
    groundReflection.texture = null
  }
}
