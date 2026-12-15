/**
 * Camera configuration — intrinsic to the canvas, not a child component.
 *
 * A camera is described by a flat config discriminated on `type`:
 *
 * - `'2d'` (default) — orthographic over the visible world rect
 *   `[x ± W/2zoom] × [y ± H/2zoom]`. `x`/`y` are the world point at the screen
 *   center, `zoom` is the ortho scale.
 * - `'perspective'` — 3D look-at view with a vertical `fov`.
 * - `'orthographic'` — 3D look-at view with an orthographic projection. Bounds
 *   come from `left`/`right`/`top`/`bottom` when given (three.js
 *   OrthographicCamera convention), otherwise from eye-to-target distance and
 *   `zoom`.
 *
 * `type` may be omitted for backward compatibility: `fov` implies perspective,
 * `target` implies orthographic, neither implies 2D.
 *
 * ```tsx
 * <canvas camera={{ x: 100, y: -50, zoom: 1.5 }}>
 *   <spine skeleton={data} />
 * </canvas>
 *
 * <canvas camera={{
 *   type: 'perspective',
 *   x: 0, y: 300, z: 500,
 *   target: { x: 0, y: 0, z: 0 },
 *   fov: Math.PI / 3,
 * }}>
 *   <mesh geometry={...} />
 * </canvas>
 *
 * <canvas camera={{
 *   type: 'orthographic',
 *   x: 0, y: 30, z: 20,
 *   target: { x: 0, y: 0, z: 0 },
 *   left: -8, right: 8, top: 5, bottom: -5,
 * }}>
 *   <mesh geometry={...} />
 * </canvas>
 * ```
 *
 * ## Z-axis
 *
 * All content lives in world space. Z=0 is the default plane; positive Z goes
 * into the screen (right-hand). Spine renders at Z=0; 3D meshes use their own.
 */

import { Mat4x4f, Vec3f, vec3f } from '@rasenjs/math'

/** Position type (accepts Vec3f or plain object). */
type Vec3Input = Vec3f | { x: number; y: number; z: number }

function toVec3(v: Vec3Input): Vec3f {
  return v instanceof Vec3f ? v : vec3f(v.x, v.y, v.z)
}

// ---------------------------------------------------------------------------
// Camera types
// ---------------------------------------------------------------------------

/** Projection type of a camera config. */
export type CameraType = '2d' | 'perspective' | 'orthographic'

/** 2D orthographic camera (default). */
export interface Camera2DConfig {
  type?: '2d'
  /** World X at the screen center. */
  x?: number
  /** World Y at the screen center. */
  y?: number
  /** Orthographic zoom. Default 1. */
  zoom?: number
}

/** 3D perspective camera. */
export interface PerspectiveCameraConfig {
  type: 'perspective'
  /** Eye world X. */
  x?: number
  /** Eye world Y. */
  y?: number
  /** Eye world Z. */
  z?: number
  /** Look-at target in world space. Default origin. */
  target?: Vec3Input
  /** Up vector for lookAt. Default (0, 1, 0). */
  up?: Vec3Input
  /** Vertical FOV in radians. */
  fov: number
  /** Near clip plane. Default 0.1. */
  near?: number
  /** Far clip plane. Default 1000. */
  far?: number
}

/** 3D orthographic camera. */
export interface OrthographicCameraConfig {
  type: 'orthographic'
  /** Eye world X. */
  x?: number
  /** Eye world Y. */
  y?: number
  /** Eye world Z. */
  z?: number
  /** Look-at target in world space. Default origin. */
  target?: Vec3Input
  /** Up vector for lookAt. Default (0, 1, 0). */
  up?: Vec3Input
  /** Near clip plane. Default 0.1. */
  near?: number
  /** Far clip plane. Default 1000. */
  far?: number
  /** Orthographic zoom, applied on top of the bounds. Default 1. */
  zoom?: number
  /**
   * Explicit orthographic bounds (three.js OrthographicCamera convention).
   * When omitted, bounds are derived from eye-to-target distance and `zoom`.
   */
  left?: number
  right?: number
  top?: number
  bottom?: number
}

/** Camera configuration — a discriminated union on `type`. */
export type CameraConfig = Camera2DConfig | PerspectiveCameraConfig | OrthographicCameraConfig

/**
 * Resolve the projection type of a camera config.
 *
 * Explicit `type` wins; otherwise `fov` implies perspective, `target` implies
 * orthographic, and neither implies 2D.
 */
export function cameraType(c: CameraConfig | undefined): CameraType {
  if (!c) return '2d'
  if (c.type) return c.type
  if ('fov' in c && c.fov != null) return 'perspective'
  if ('target' in c && c.target != null) return 'orthographic'
  return '2d'
}

/** Type guard: does this config need a lookAt view (3D)? */
export function isLookAtCamera(c: CameraConfig | undefined): boolean {
  return cameraType(c) !== '2d'
}

// ---------------------------------------------------------------------------
// Matrix computation
// ---------------------------------------------------------------------------

/**
 * Compute the projection × view matrix from a camera config.
 *
 * 2D: ortho over the visible world rect [x ± W/2zoom] × [y ± H/2zoom] —
 * correct NDC output (pixels are NOT clip space), pan = world point at the
 * screen center, matching the Canvas2D composition
 * translate(W/2,H/2) ∘ scale(Z,-Z) ∘ translate(-x,-y).
 *
 * 3D: lookAt view; perspective (fov) or orthographic projection.
 */
export function computeCameraMatrix(
  config: CameraConfig | undefined,
  canvasWidth: number,
  canvasHeight: number
): { projection: Mat4x4f; view: Mat4x4f } {
  const type = cameraType(config)

  if (type === '2d') {
    const c = (config ?? {}) as Camera2DConfig
    const x = c.x ?? 0
    const y = c.y ?? 0
    const zoom = c.zoom ?? 1

    const halfW = canvasWidth / (2 * zoom)
    const halfH = canvasHeight / (2 * zoom)
    const projection = Mat4x4f.ortho(
      x - halfW, x + halfW,
      y - halfH, y + halfH,
      -1000, 1000
    )
    const view = Mat4x4f.identity()
    return { projection, view }
  }

  // 3D look-at mode
  const c = config as PerspectiveCameraConfig | OrthographicCameraConfig
  const eye = vec3f(c.x ?? 0, c.y ?? 0, c.z ?? 0)
  const target = toVec3(c.target ?? { x: 0, y: 0, z: 0 })
  const up = c.up ? toVec3(c.up) : vec3f(0, 1, 0)
  const near = c.near ?? 0.1
  const far = c.far ?? 1000
  const aspect = canvasWidth / canvasHeight

  const view = Mat4x4f.lookAt(eye, target, up)

  if (type === 'perspective') {
    const projection = Mat4x4f.perspective((c as PerspectiveCameraConfig).fov, aspect, near, far)
    return { projection, view }
  }

  // Orthographic
  const o = c as OrthographicCameraConfig
  const zoom = o.zoom ?? 1
  if (o.left != null && o.right != null && o.top != null && o.bottom != null) {
    // Explicit bounds (three.js OrthographicCamera convention: zoom divides).
    const projection = Mat4x4f.ortho(
      o.left / zoom, o.right / zoom,
      o.bottom / zoom, o.top / zoom,
      near, far
    )
    return { projection, view }
  }
  // Bounds from eye-to-target distance, scaled by zoom
  const dist = eye.subtract(target).length()
  const halfH = dist / (2 * zoom)
  const halfW = halfH * aspect
  const projection = Mat4x4f.ortho(-halfW, halfW, -halfH, halfH, near, far)
  return { projection, view }
}
