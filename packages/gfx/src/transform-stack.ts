/**
 * Group-hierarchy transform state + stack, shared by every backend.
 *
 * `rotation` is an alias for rotationZ (2D compatibility). The composition
 * (push) math lives here ONCE — RenderContext and WebGPURoot both own a
 * TransformStack, so group nesting composes identically on WebGL and WebGPU.
 *
 * ## Why the state carries a matrix
 *
 * The decomposed fields (tx/ty/tz + Euler angles) compose correctly only for
 * 2D: adding Euler angles is not matrix multiplication, and rotating a child
 * translation by the parent's rotationZ alone ignores the parent's X/Y
 * rotation. A 3D hierarchy (a player yawing while its body pitches, a crate
 * sliding along a rotated station) needs the real thing, so `matrix` holds the
 * composed world transform and 3D components submit it directly. The
 * decomposed fields stay for the 2D components, whose math is unchanged.
 */

import { Mat4x4f } from '@rasenjs/math'

export interface TransformState {
  tx: number
  ty: number
  tz: number
  rotation: number      // Alias for rotationZ (2D compatibility)
  rotationX: number
  rotationY: number
  rotationZ: number
  scaleX: number
  scaleY: number
  scaleZ: number
  opacity: number
  /** Composed world matrix of the whole ancestor chain (T·Rx·Ry·Rz·S). */
  matrix: Mat4x4f
}

export const IDENTITY_TRANSFORM: TransformState = {
  tx: 0,
  ty: 0,
  tz: 0,
  rotation: 0,
  rotationX: 0,
  rotationY: 0,
  rotationZ: 0,
  scaleX: 1,
  scaleY: 1,
  scaleZ: 1,
  opacity: 1,
  matrix: Mat4x4f.identity(),
}

/**
 * Build the local matrix for one transform input, in the same order the batch
 * renderer's `toMatrixInput` uses: T · Rx · Ry · Rz · S.
 */
export function localMatrix(transform: {
  tx?: number
  ty?: number
  tz?: number
  rotationX?: number
  rotationY?: number
  rotationZ?: number
  scaleX?: number
  scaleY?: number
  scaleZ?: number
}): Mat4x4f {
  const tx = transform.tx ?? 0
  const ty = transform.ty ?? 0
  const tz = transform.tz ?? 0
  const rx = transform.rotationX ?? 0
  const ry = transform.rotationY ?? 0
  const rz = transform.rotationZ ?? 0
  const sx = transform.scaleX ?? 1
  const sy = transform.scaleY ?? 1
  const sz = transform.scaleZ ?? 1

  // T · Rx · Ry · Rz · S, evaluated in closed form.
  //
  // The obvious version chains five `Mat4x4f` multiplies, which allocates six
  // matrices and runs 80 multiply-adds per call — and `TransformStack.push`
  // calls this for every group, every frame. The rotation product is three
  // 3x3 matrices; writing it out costs 12 multiplies and ONE allocation.
  const ca = Math.cos(rx)
  const sa = Math.sin(rx)
  const cb = Math.cos(ry)
  const sb = Math.sin(ry)
  const cc = Math.cos(rz)
  const sc = Math.sin(rz)

  // R = Rx · Ry · Rz (row-major entries).
  const r00 = cb * cc
  const r01 = -cb * sc
  const r02 = sb
  const r10 = ca * sc + sa * sb * cc
  const r11 = ca * cc - sa * sb * sc
  const r12 = -sa * cb
  const r20 = sa * sc - ca * sb * cc
  const r21 = sa * cc + ca * sb * sc
  const r22 = ca * cb

  // Column-major storage: scale the columns, then drop the translation in.
  return new Mat4x4f([
    r00 * sx, r10 * sx, r20 * sx, 0,
    r01 * sy, r11 * sy, r21 * sy, 0,
    r02 * sz, r12 * sz, r22 * sz, 0,
    tx, ty, tz, 1,
  ])
}

/**
 * Compose a 2D component's local transform with the current world matrix.
 *
 * 2D primitives submit `M_world = M_parent · T(tx,ty,tz) · Rz(rotation) · S(sx,sy)`.
 * Multiplying the composed parent matrix is the same path 3D components take.
 * Rebuilding the transform from the decomposed TRS fields cannot represent the
 * shear produced by a non-uniform parent scale followed by a child rotation.
 */
export function composeLocal2D(
  transform: TransformState,
  tx: number,
  ty: number,
  tz: number,
  rotationZ: number,
  scaleX: number,
  scaleY: number,
): Mat4x4f {
  return transform.matrix.multiply(
    localMatrix({ tx, ty, tz, rotationZ, scaleX, scaleY }),
  )
}

/** Object form accepted by addShape/pushTransform (fields default like the
 *  identity). */
export interface TransformInput {
  tx: number
  ty: number
  tz?: number
  rotationX?: number
  rotationY?: number
  rotationZ?: number
  scaleX?: number
  scaleY?: number
  scaleZ?: number
  opacity?: number
}

export class TransformStack {
  private current: TransformState = { ...IDENTITY_TRANSFORM }
  private stack: TransformState[] = []

  push(transform: Partial<TransformState>): void {
    this.stack.push({ ...this.current })

    const tx = transform.tx ?? 0
    const ty = transform.ty ?? 0
    const tz = transform.tz ?? 0
    const rotationX = transform.rotationX ?? 0
    const rotationY = transform.rotationY ?? 0
    const rotationZ = transform.rotationZ ?? 0
    const scaleX = transform.scaleX ?? 1
    const scaleY = transform.scaleY ?? 1
    const scaleZ = transform.scaleZ ?? 1
    const opacity = transform.opacity ?? 1

    const parent = this.current

    const cos = Math.cos(parent.rotationZ)
    const sin = Math.sin(parent.rotationZ)
    const rotatedX = tx * cos - ty * sin
    const rotatedY = tx * sin + ty * cos

    this.current = {
      tx: parent.tx + rotatedX * parent.scaleX,
      ty: parent.ty + rotatedY * parent.scaleY,
      tz: parent.tz + tz * parent.scaleZ,
      rotation: parent.rotationZ + rotationZ,  // Alias for rotationZ
      rotationX: parent.rotationX + rotationX,
      rotationY: parent.rotationY + rotationY,
      rotationZ: parent.rotationZ + rotationZ,
      scaleX: parent.scaleX * scaleX,
      scaleY: parent.scaleY * scaleY,
      scaleZ: parent.scaleZ * scaleZ,
      opacity: parent.opacity * opacity,
      matrix: parent.matrix.multiply(
        localMatrix({ tx, ty, tz, rotationX, rotationY, rotationZ, scaleX, scaleY, scaleZ }),
      ),
    }
  }

  pop(): void {
    const previous = this.stack.pop()
    if (previous) {
      this.current = previous
    }
  }

  /** A shallow copy of the current state; `matrix` is shared and must not be mutated. */
  snapshot(): TransformState {
    return { ...this.current }
  }

  /** The current composed world matrix (no allocation). */
  currentMatrix(): Mat4x4f {
    return this.current.matrix
  }

  reset(): void {
    this.stack = []
    this.current = { ...IDENTITY_TRANSFORM }
  }
}
