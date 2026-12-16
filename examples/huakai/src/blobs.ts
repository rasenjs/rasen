/**
 * Blob shadow assets — the soft contact shadow under the gardener and pots.
 *
 * Port of the original's radial-gradient texture on a 1×1 quad. The quads
 * themselves are `<mesh>` nodes in the scene; this module only owns the
 * shared texture and the unit quad geometry.
 */

import type { Geo } from './geo'

/** 96×96 radial gradient: dark centre fading to transparent. */
export function createBlobTexture(): HTMLCanvasElement {
  const canvas = document.createElement('canvas')
  canvas.width = canvas.height = 96
  const ctx = canvas.getContext('2d')!
  const grad = ctx.createRadialGradient(48, 48, 0, 48, 48, 48)
  grad.addColorStop(0, 'rgba(58,25,10,.76)')
  grad.addColorStop(0.52, 'rgba(66,28,4,.42)')
  grad.addColorStop(1, 'rgba(84,38,14,0)')
  ctx.fillStyle = grad
  ctx.fillRect(0, 0, 96, 96)
  return canvas
}

/** A 1×1 quad in the XZ plane, UV-mapped to the full texture. */
export const BLOB_QUAD: Geo = {
  vertices: new Float32Array([
    -0.5, 0, -0.5,
    0.5, 0, -0.5,
    0.5, 0, 0.5,
    -0.5, 0, 0.5,
  ]),
  uv: new Float32Array([0, 0, 1, 0, 1, 1, 0, 1]),
  indices: new Uint32Array([0, 1, 2, 0, 2, 3]),
}
