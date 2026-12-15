/**
 * Camera types: 2D, perspective and orthographic configs resolve to the right
 * projection, and the legacy flat configs (no `type`) still infer correctly.
 */

import { describe, expect, it } from 'vitest'
import { cameraType, computeCameraMatrix, isLookAtCamera, type CameraConfig } from './camera'

/** Project a world point to NDC with the given config. */
function ndc(config: CameraConfig | undefined, world: { x: number; y: number; z: number }, w = 800, h = 600) {
  const { projection: p, view: v } = computeCameraMatrix(config, w, h)
  const view = v.source
  const projection = p.source
  const vx = [
    view[0] * world.x + view[4] * world.y + view[8] * world.z + view[12],
    view[1] * world.x + view[5] * world.y + view[9] * world.z + view[13],
    view[2] * world.x + view[6] * world.y + view[10] * world.z + view[14],
  ]
  const cx = projection[0] * vx[0] + projection[4] * vx[1] + projection[8] * vx[2] + projection[12]
  const cy = projection[1] * vx[0] + projection[5] * vx[1] + projection[9] * vx[2] + projection[13]
  const cw = projection[3] * vx[0] + projection[7] * vx[1] + projection[11] * vx[2] + projection[15]
  return { x: cx / cw, y: cy / cw }
}

describe('cameraType', () => {
  it('defaults to 2d', () => {
    expect(cameraType(undefined)).toBe('2d')
    expect(cameraType({ x: 1, y: 2, zoom: 3 })).toBe('2d')
  })

  it('infers perspective from fov and orthographic from target', () => {
    expect(cameraType({ x: 0, y: 0, z: 5, target: { x: 0, y: 0, z: 0 }, fov: 1 })).toBe('perspective')
    expect(cameraType({ x: 0, y: 0, z: 5, target: { x: 0, y: 0, z: 0 } })).toBe('orthographic')
  })

  it('honours an explicit type', () => {
    expect(cameraType({ type: 'orthographic', x: 0, y: 0, z: 5, target: { x: 0, y: 0, z: 0 } })).toBe('orthographic')
    expect(cameraType({ type: 'perspective', x: 0, y: 0, z: 5, fov: 1 })).toBe('perspective')
  })

  it('isLookAtCamera is true for both 3D types', () => {
    expect(isLookAtCamera({ x: 0, y: 0, zoom: 1 })).toBe(false)
    expect(isLookAtCamera({ type: 'perspective', fov: 1 })).toBe(true)
    expect(isLookAtCamera({ type: 'orthographic', target: { x: 0, y: 0, z: 0 } })).toBe(true)
  })
})

describe('computeCameraMatrix', () => {
  it('2d: the pan point lands at the screen center', () => {
    const at = ndc({ x: 10, y: -4, zoom: 2 }, { x: 10, y: -4, z: 0 })
    expect(at.x).toBeCloseTo(0, 5)
    expect(at.y).toBeCloseTo(0, 5)
  })

  it('perspective: the target lands at the screen center', () => {
    const at = ndc(
      { type: 'perspective', x: 0, y: 0, z: 10, target: { x: 0, y: 0, z: 0 }, fov: Math.PI / 3 },
      { x: 0, y: 0, z: 0 }
    )
    expect(at.x).toBeCloseTo(0, 5)
    expect(at.y).toBeCloseTo(0, 5)
  })

  it('orthographic: explicit bounds map to the NDC edges', () => {
    const config: CameraConfig = {
      type: 'orthographic',
      x: 0, y: 0, z: 10,
      target: { x: 0, y: 0, z: 0 },
      left: -4, right: 4, top: 3, bottom: -3,
    }
    // The camera looks down -Z, so world +X is screen right and +Y is screen up.
    expect(ndc(config, { x: 4, y: 0, z: 0 }).x).toBeCloseTo(1, 5)
    expect(ndc(config, { x: -4, y: 0, z: 0 }).x).toBeCloseTo(-1, 5)
    expect(ndc(config, { x: 0, y: 3, z: 0 }).y).toBeCloseTo(1, 5)
    expect(ndc(config, { x: 0, y: -3, z: 0 }).y).toBeCloseTo(-1, 5)
  })

  it('orthographic: zoom divides the explicit bounds', () => {
    const config: CameraConfig = {
      type: 'orthographic',
      x: 0, y: 0, z: 10,
      target: { x: 0, y: 0, z: 0 },
      left: -4, right: 4, top: 3, bottom: -3,
      zoom: 2,
    }
    // With zoom 2 the visible half-width is 2, so x=2 is the right edge.
    expect(ndc(config, { x: 2, y: 0, z: 0 }).x).toBeCloseTo(1, 5)
  })

  it('orthographic: bounds are derived from distance when not given', () => {
    const config: CameraConfig = {
      type: 'orthographic',
      x: 0, y: 0, z: 10,
      target: { x: 0, y: 0, z: 0 },
    }
    // halfH = dist / 2 = 5, halfW = 5 * (800/600)
    expect(ndc(config, { x: 0, y: 5, z: 0 }).y).toBeCloseTo(1, 5)
    expect(ndc(config, { x: 5 * (800 / 600), y: 0, z: 0 }).x).toBeCloseTo(1, 5)
  })
})
