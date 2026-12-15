/**
 * TransformStack — 3D composition.
 *
 * The decomposed fields compose correctly only for 2D. These tests pin the
 * matrix path that 3D components submit: a child translation must follow the
 * parent's Y rotation, and nested rotations must multiply rather than add.
 */

import { describe, expect, it } from 'vitest'
import { Mat4x4f } from '@rasenjs/math'
import { TransformStack, localMatrix } from './transform-stack'

function worldPoint(stack: TransformStack, x: number, y: number, z: number) {
  const m = stack.snapshot().matrix.source
  return {
    x: m[0] * x + m[4] * y + m[8] * z + m[12],
    y: m[1] * x + m[5] * y + m[9] * z + m[13],
    z: m[2] * x + m[6] * y + m[10] * z + m[14],
  }
}

describe('TransformStack 3D composition', () => {
  it('rotates a child translation by the parent Y rotation', () => {
    const stack = new TransformStack()
    stack.push({ tx: 10, ty: 0, tz: 0, rotationY: Math.PI / 2 })
    stack.push({ tx: 2, ty: 0, tz: 0 })

    const p = worldPoint(stack, 0, 0, 0)
    // Ry(90°) maps +X to -Z: the child sits at (10, 0, -2), not (12, 0, 0).
    expect(p.x).toBeCloseTo(10, 5)
    expect(p.y).toBeCloseTo(0, 5)
    expect(p.z).toBeCloseTo(-2, 5)
  })

  it('composes parent Y and child X rotations as matrices', () => {
    const stack = new TransformStack()
    stack.push({ rotationY: Math.PI / 2 })
    stack.push({ rotationX: Math.PI / 2 })

    // A point on +Y under Rx(90°) goes to +Z, then Ry(90°) maps +Z to +X.
    const p = worldPoint(stack, 0, 1, 0)
    expect(p.x).toBeCloseTo(1, 5)
    expect(p.y).toBeCloseTo(0, 5)
    expect(p.z).toBeCloseTo(0, 5)
  })

  it('keeps the 2D rotationZ composition unchanged', () => {
    const stack = new TransformStack()
    stack.push({ tx: 100, ty: 100, rotationZ: Math.PI / 2 })
    stack.push({ tx: 10, ty: 0 })

    const p = worldPoint(stack, 0, 0, 0)
    expect(p.x).toBeCloseTo(100, 5)
    expect(p.y).toBeCloseTo(110, 5)
  })

  it('restores the parent matrix on pop', () => {
    const stack = new TransformStack()
    stack.push({ tx: 5, rotationY: 1 })
    const before = stack.snapshot().matrix.source.slice()
    stack.push({ tx: 3 })
    stack.pop()
    expect(Array.from(stack.snapshot().matrix.source)).toEqual(Array.from(before))
  })
})

describe('localMatrix', () => {
  /** The chained definition the closed form replaced — the reference. */
  const reference = (t: {
    tx?: number; ty?: number; tz?: number
    rotationX?: number; rotationY?: number; rotationZ?: number
    scaleX?: number; scaleY?: number; scaleZ?: number
  }) =>
    Mat4x4f.identity()
      .multiply(Mat4x4f.translate(t.tx ?? 0, t.ty ?? 0, t.tz ?? 0))
      .multiply(Mat4x4f.rotateX(t.rotationX ?? 0))
      .multiply(Mat4x4f.rotateY(t.rotationY ?? 0))
      .multiply(Mat4x4f.rotateZ(t.rotationZ ?? 0))
      .multiply(Mat4x4f.scale(t.scaleX ?? 1, t.scaleY ?? 1, t.scaleZ ?? 1))

  it('matches the chained T·Rx·Ry·Rz·S for arbitrary transforms', () => {
    const cases = [
      {},
      { tx: 1, ty: 2, tz: 3 },
      { rotationX: 0.3, rotationY: -0.7, rotationZ: 1.1 },
      { tx: -4, ty: 5, tz: 6, rotationX: 1.2, rotationY: 0.4, rotationZ: -2.3, scaleX: 2, scaleY: 0.5, scaleZ: 3 },
      { rotationY: Math.PI / 2, scaleX: 0.25, scaleY: 4, scaleZ: 1.5 },
    ]
    for (const c of cases) {
      const a = localMatrix(c).source
      const b = reference(c).source
      for (let i = 0; i < 16; i++) expect(a[i]).toBeCloseTo(b[i], 5)
    }
  })
})
