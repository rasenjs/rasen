/**
 * Regression tests for the 2D transform / geometry review fixes
 * (docs/gfx-standards-review/03-transforms-geometry.md T-01..T-06).
 */
import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import { setReactiveRuntime } from '@rasenjs/core'
import { Mat4x4f, vec3f } from '@rasenjs/math'
import { createRoot, type GlContext, type GfxNode } from '../../node'
import { getRenderContext } from '../../renderer/gl/index'
import { createMockWebGLContext, createMockReactiveRuntime } from '../../test-utils'
import { group } from '../../components/2d/group'
import { rect } from '../../components/2d/rect'
import { wedge } from '../../components/2d/wedge'
import { polygon } from '../../components/2d/polygon'
import { line } from '../../components/2d/line'
import { box } from '../../components/3d/primitives/box'

interface Submission {
  vertices: Float32Array
  transform: Mat4x4f
}

describe('2D transform and geometry fixes', () => {
  let gl: GlContext
  let root: GfxNode & { requestRedraw(): void }
  let submissions: Submission[]
  let rcs: { addShape: (...args: unknown[]) => unknown; addShapeWith: (...args: unknown[]) => unknown }
  let originalAddShape: (...args: unknown[]) => unknown
  let originalAddShapeWith: (...args: unknown[]) => unknown
  let cleanups: Array<(() => void) | undefined>

  beforeEach(() => {
    setReactiveRuntime(createMockReactiveRuntime())
    gl = createMockWebGLContext()
    root = createRoot(gl, { schedule: () => () => {} })
    cleanups = []
    submissions = []

    rcs = getRenderContext(gl) as unknown as typeof rcs
    originalAddShape = rcs.addShape
    originalAddShapeWith = rcs.addShapeWith

    const record = (args: unknown[]): void => {
      let vertices: unknown
      let transform: unknown
      if (typeof args[0] === 'string') {
        vertices = args[1]
        transform = args[3]
      } else {
        vertices = args[0]
        transform = args[2]
      }
      if (vertices instanceof Float32Array && transform instanceof Mat4x4f) {
        submissions.push({ vertices, transform })
      }
    }

    rcs.addShape = function (this: unknown, ...args: unknown[]) {
      record(args)
      return originalAddShape.apply(this, args)
    }
    rcs.addShapeWith = function (this: unknown, ...args: unknown[]) {
      record(args)
      return originalAddShapeWith.apply(this, args)
    }
  })

  afterEach(() => {
    rcs.addShape = originalAddShape
    rcs.addShapeWith = originalAddShapeWith
    for (const fn of cleanups) fn?.()
  })

  const render = (): void => {
    submissions = []
    root.requestRedraw()
  }

  it('T-01: composes parent non-uniform scale with a child rotation via the matrix', () => {
    const unmount = group({
      scaleX: 2,
      scaleY: 1,
      children: [
        rect({
          x: 0,
          y: 0,
          width: 1,
          height: 1,
          rotation: Math.PI / 4,
          fill: '#ffffff',
        }),
      ],
    })(root, undefined)
    cleanups.push(unmount)

    render()
    expect(submissions.length).toBe(1)

    // M_world = S(2,1) · Rz(45°). The old decomposed path effectively built
    // Rz(45°) · S(2,1), giving (√2, √2) for local (1, 0) instead of (√2, √2/2).
    const p = submissions[0].transform.transformPoint(vec3f(1, 0, 0))
    expect(p.x).toBeCloseTo(Math.SQRT2, 5)
    expect(p.y).toBeCloseTo(Math.SQRT2 / 2, 5)
  })

  it('T-01: applies a parent X/Y rotation to a 2D child translation', () => {
    const unmount = group({
      rotationY: Math.PI / 2,
      children: [
        rect({
          x: 10,
          y: 0,
          width: 1,
          height: 1,
          fill: '#ffffff',
        }),
      ],
    })(root, undefined)
    cleanups.push(unmount)

    render()
    expect(submissions.length).toBe(1)

    const origin = submissions[0].transform.transformPoint(vec3f(0, 0, 0))
    // Ry(90°) maps +X to -Z.
    expect(origin.x).toBeCloseTo(0, 5)
    expect(origin.y).toBeCloseTo(0, 5)
    expect(origin.z).toBeCloseTo(-10, 5)
  })

  it('T-02: wedge applies its own rotation exactly once', () => {
    const unmount = wedge({
      x: 0,
      y: 0,
      radius: 10,
      angle: Math.PI / 2,
      rotation: Math.PI / 2,
      fill: '#ffffff',
    })(root, undefined)
    cleanups.push(unmount)

    render()
    expect(submissions.length).toBe(1)
    const { vertices, transform } = submissions[0]

    const normalize = (a: number) => ((a % (Math.PI * 2)) + Math.PI * 2) % (Math.PI * 2)
    let outerSamples = 0
    for (let i = 0; i < vertices.length; i += 9) {
      // Each segment is (center, rim, rim); check the two rim vertices.
      for (let k = 1; k < 3; k++) {
        const base = i + k * 3
        const p = transform.transformPoint(vec3f(vertices[base], vertices[base + 1], vertices[base + 2]))
        if (Math.hypot(p.x, p.y) < 9.9) continue
        const angle = normalize(Math.atan2(p.y, p.x))
        expect(angle).toBeGreaterThanOrEqual(Math.PI / 2 - 1e-3)
        expect(angle).toBeLessThanOrEqual(Math.PI + 1e-3)
        outerSamples++
      }
    }
    expect(outerSamples).toBeGreaterThan(0)
  })

  it('T-03: polygon follows custom points after a pure translation', () => {
    const points = [
      { x: 10, y: 0 },
      { x: 20, y: 0 },
      { x: 15, y: 10 },
    ]
    const unmount = polygon({ points, fill: '#ffffff' })(root, undefined)
    cleanups.push(unmount)

    render()
    expect(submissions.length).toBe(1)
    const before = submissions[0].transform
    expect(before.source[12]).toBeCloseTo(15, 4)
    expect(before.source[13]).toBeCloseTo(10 / 3, 4)

    for (const p of points) {
      p.x += 50
      p.y += 20
    }
    render()
    expect(submissions.length).toBe(1)
    const after = submissions[0].transform
    expect(after.source[12]).toBeCloseTo(65, 4)
    expect(after.source[13]).toBeCloseTo(10 / 3 + 20, 4)
  })

  it('T-06: zero-length line produces an empty geometry with no NaN', () => {
    const unmount = line({
      x1: 5,
      y1: 7,
      x2: 5,
      y2: 7,
      stroke: '#ffffff',
      lineWidth: 2,
    })(root, undefined)
    cleanups.push(unmount)

    render()
    expect(submissions.length).toBe(1)
    const { vertices } = submissions[0]
    expect(vertices.length).toBe(0)
    for (const v of vertices) expect(Number.isNaN(v)).toBe(false)
  })

  it('T-04: box faces are wound CCW when seen from outside', () => {
    const unmount = box({
      width: 1,
      height: 1,
      depth: 1,
      fill: '#ffffff',
    })(root, undefined)
    cleanups.push(unmount)

    render()
    expect(submissions.length).toBe(6)

    for (const { vertices } of submissions) {
      for (let tri = 0; tri < 2; tri++) {
        const base = tri * 9
        const a = vec3f(vertices[base], vertices[base + 1], vertices[base + 2])
        const b = vec3f(vertices[base + 3], vertices[base + 4], vertices[base + 5])
        const c = vec3f(vertices[base + 6], vertices[base + 7], vertices[base + 8])
        const normal = b.subtract(a).cross(c.subtract(a))
        const centroid = vec3f(
          (a.x + b.x + c.x) / 3,
          (a.y + b.y + c.y) / 3,
          (a.z + b.z + c.z) / 3,
        )
        expect(normal.dot(centroid)).toBeGreaterThan(0)
      }
    }
  })
})
