/**
 * Gloved hands — port of the procedural hand builder in the original
 * `src/weapons/rig.js` (`Vv` and its helpers).
 *
 * The original builds the palm, fingers, thumb, cuff and sleeve as lofted
 * rings with HDR vertex colours that multiply the dark `glove_fabric` base
 * colour into tan gloves, blue sleeves and orange stripes. The Rasen port
 * keeps the same geometry and vertex colours.
 */

import {
  applyWorldUV,
  computeVertexNormals,
  mergeGeos,
  type Geo,
} from './geometry.ts'
import { Mat4, Quat, Vec3 } from './math.ts'

/** Clamps a value to [0, 1]. */
const clamp01 = (value: number): number => (value < 0 ? 0 : value > 1 ? 1 : value)
/** Smoothstep between `edge0` and `edge1` (the original's `xl`). */
const smoothRange = (edge0: number, edge1: number, x: number): number => {
  const t = clamp01((x - edge0) / (edge1 - edge0))
  return t * t * (3 - 2 * t)
}
/** Signed power: keeps the sign of `x` while raising its magnitude to `exponent` (original `Ff`). */
const signedPow = (x: number, exponent: number): number => Math.sign(x) * Math.pow(Math.abs(x), exponent)
/** Deterministic 1D hash in [0, 1) used for sleeve fabric variation (original `vC`). */
const hash1 = (seed: number): number => {
  const n = Math.sin(seed * 127.1 + 311.7) * 43758.5453
  return n - Math.floor(n)
}

// HDR vertex-colour palette from the original `rig.js`.
const COL_TAN_BRIGHT: [number, number, number] = [31, 21.5, 12.5]
const COL_PAD_GREY: [number, number, number] = [5.6, 5.3, 5]
const COL_PALM_SHADOW: [number, number, number] = [3.2, 3.1, 3]
const COL_BROWN_MID: [number, number, number] = [12.5, 10, 7.6]
const COL_TAN_MID: [number, number, number] = [16, 11, 6.6]
const COL_TRIM_DARK: [number, number, number] = [3, 2.6, 2.2]
const COL_TAN_HIGHLIGHT: [number, number, number] = [36, 27, 16]
const COL_CUFF_TAN: [number, number, number] = [20, 14, 8.4]
const COL_CUFF_DARK: [number, number, number] = [4.8, 4.5, 4.2]
const COL_THUMB_ORANGE: [number, number, number] = [30, 9.5, 2.2]
const COL_SLEEVE_BLUE: [number, number, number] = [5, 6.9, 9]
const COL_CUFF_ORANGE: [number, number, number] = [30, 9.5, 2.2]
const COL_CUFF_WHITE: [number, number, number] = [26, 26, 25]

const FORWARD_DIR = new Vec3(0, 0, -1)
const scratchVec = new Vec3()

/** Lofts closed rings of vertices into a triangle mesh (the original `Vv` helper). */
class RingLoft {
  /** Vertices per ring. */
  readonly segmentCount: number
  /** Flat vertex positions (x, y, z per vertex). */
  positions: number[] = []
  /** Flat HDR vertex colours (r, g, b per vertex). */
  colors: number[] = []
  /** Indices of rings whose normals should be averaged across the ring. */
  weldedRings: number[] = []

  constructor(segmentCount: number) {
    this.segmentCount = segmentCount
  }

  /** Appends one vertex with an optional colour multiplier. */
  pushVertex(point: Vec3, color: readonly [number, number, number] = [1, 1, 1], shade = 1): void {
    this.positions.push(point.x, point.y, point.z)
    this.colors.push(color[0] * shade, color[1] * shade, color[2] * shade)
  }

  /** Number of complete rings pushed so far. */
  ringCount(): number {
    return this.positions.length / 3 / this.segmentCount
  }

  /** Marks the most recent ring as a collapsed (welded) cap ring. */
  weldLastRing(): void {
    this.weldedRings.push(this.ringCount() - 1)
  }

  /** Builds the mesh, connecting adjacent rings into quads (two triangles). */
  build(flip = false): Geo {
    const segments = this.segmentCount
    const rings = this.ringCount()
    const indices: number[] = []
    for (let ring = 0; ring < rings - 1; ring++) {
      for (let i = 0; i < segments; i++) {
        const current = ring * segments + i
        const next = ring * segments + ((i + 1) % segments)
        const currentAbove = current + segments
        const nextAbove = next + segments
        if (flip) indices.push(current, next, currentAbove, next, nextAbove, currentAbove)
        else indices.push(current, currentAbove, next, next, currentAbove, nextAbove)
      }
    }
    const geo: Geo = {
      vertices: new Float32Array(this.positions),
      colors: new Float32Array(this.colors),
      uv: new Float32Array((this.positions.length / 3) * 2),
      indices,
    }
    computeVertexNormals(geo)
    const normals = geo.normals!
    for (const ring of this.weldedRings) {
      // Average normals around the collapsed ring so the cap shades smoothly.
      let nx = 0
      let ny = 0
      let nz = 0
      for (let i = 0; i < segments; i++) {
        nx += normals[(ring * segments + i) * 3]
        ny += normals[(ring * segments + i) * 3 + 1]
        nz += normals[(ring * segments + i) * 3 + 2]
      }
      const len = Math.hypot(nx, ny, nz) || 1
      for (let i = 0; i < segments; i++) {
        normals[(ring * segments + i) * 3] = nx / len
        normals[(ring * segments + i) * 3 + 1] = ny / len
        normals[(ring * segments + i) * 3 + 2] = nz / len
      }
    }
    return geo
  }
}

/** Samples a parametric surface over `(u, v)` grid lines into a vertex-coloured `Geo`. */
function gridSurface(
  us: number[],
  vs: number[],
  evaluate: (u: number, v: number, out: Vec3) => readonly [number, number, number]
): Geo {
  const positions: number[] = []
  const colors: number[] = []
  const indices: number[] = []
  const uCount = us.length
  const vCount = vs.length
  for (let vi = 0; vi < vCount; vi++) {
    for (let ui = 0; ui < uCount; ui++) {
      const color = evaluate(us[ui], vs[vi], scratchVec)
      positions.push(scratchVec.x, scratchVec.y, scratchVec.z)
      colors.push(color[0], color[1], color[2])
    }
  }
  for (let vi = 0; vi < vCount - 1; vi++) {
    for (let ui = 0; ui < uCount - 1; ui++) {
      const a = vi * uCount + ui
      const b = a + 1
      const c = a + uCount
      const d = c + 1
      indices.push(a, b, c, b, d, c)
    }
  }
  const geo: Geo = {
    vertices: new Float32Array(positions),
    colors: new Float32Array(colors),
    uv: new Float32Array((positions.length / 3) * 2),
    indices,
  }
  computeVertexNormals(geo)
  return geo
}

/** Default parametric grid samples ([-1, 1] with denser points near the edges). */
const DEFAULT_GRID = [-1, -0.9, -0.5, 0, 0.5, 0.9, 1]
/** Parameter fade near the grid edges: -1 marks the border ring, 0.82 the shoulder, 1 the interior. */
const edgeFade = (value: number): number =>
  Math.abs(value) > 0.95 ? -1 : Math.abs(value) > 0.8 ? 0.82 : 1

/**
 * Builds a raised/embossed surface patch on the hand (stitch lines, pads,
 * knuckle guards, cuffs).
 *
 * @param centerU Centre of the patch along the U axis
 * @param centerV Centre of the patch along the V axis
 * @param halfU Half-extent along U
 * @param halfV Half-extent along V
 * @param offset Thickness offset above the base surface
 * @param color Base colour or `(u, v) => rgb`
 * @param height Height of the base surface at `(u, v)`
 * @param transform Optional post-transform applied to each vertex
 * @param flipV Mirror the V axis
 * @param us U grid samples
 * @param vs V grid samples
 */
function patch(
  centerU: number,
  centerV: number,
  halfU: number,
  halfV: number,
  offset: number,
  color: readonly [number, number, number] | ((u: number, v: number) => readonly [number, number, number]),
  height: (u: number, v: number) => number,
  transform: ((p: Vec3) => void) | null = null,
  flipV = false,
  us: number[] = DEFAULT_GRID,
  vs: number[] = DEFAULT_GRID
): Geo {
  return gridSurface(us, vs, (u, v, out) => {
    const uPos = centerU + u * halfU
    const vPos = centerV + (flipV ? v : -v) * halfV
    const fade = Math.min(edgeFade(u), edgeFade(v))
    // Border rings sink slightly below the base surface; interior rings rise by `offset`.
    const thickness = height(uPos, vPos) + (fade < 0 ? -0.0022 : offset * fade)
    out.set(uPos, flipV ? -thickness : thickness, vPos)
    if (transform) transform(out)
    const base = typeof color === 'function' ? color(u, v) : color
    const shade = fade < 0 ? 0.5 : fade < 1 ? 0.8 : 1
    return [base[0] * shade, base[1] * shade, base[2] * shade]
  })
}

/** Base placement and proportions of one finger. */
interface FingerBase {
  base: [number, number, number]
  len: [number, number, number]
  rad: [number, number, number, number]
}

/** Default finger bases (index, middle, ring, pinky) in hand-local metres. */
const FINGER_BASES: FingerBase[] = [
  { base: [-0.031, 0, -0.094], len: [0.044, 0.026, 0.022], rad: [0.0096, 0.009, 0.0083, 0.0076] },
  { base: [-0.0105, 0.001, -0.099], len: [0.049, 0.03, 0.023], rad: [0.0097, 0.0091, 0.0084, 0.0077] },
  { base: [0.0105, 0, -0.095], len: [0.045, 0.028, 0.022], rad: [0.0094, 0.0088, 0.0081, 0.0074] },
  { base: [0.03, -0.002, -0.086], len: [0.035, 0.021, 0.02], rad: [0.0084, 0.0078, 0.0072, 0.0066] },
]

/** Ring cross-section angles (radians), denser around the palm and back of the finger. */
const RING_ANGLES = [12, 34, 44, 68, 90, 112, 136, 146, 168, 192, 220, 245, 270, 295, 320, 348].map(
  (degrees) => (degrees * Math.PI) / 180
)
const RING_SEGMENTS = RING_ANGLES.length
const PAD_OFFSET = 0.0012
/** Fractions along a finger phalanx where knuckle rings are placed. */
const KNUCKLE_STEPS = [0.14, 0.22, 0.27, 0.73, 0.78, 0.88]
const DEFAULT_BUMP = [0.1, 0.17, 0.1]

/** Full description of one finger including its joint orientations and padding options. */
interface FingerSpec extends FingerBase {
  /** Joint quaternions (root + 3 phalanges). */
  jointQuats: Quat[]
  /** Per-phalanx pad flags. */
  pads?: number[]
  /** Phalanx index that receives the grip patch. */
  patchJoint?: number
  /** Per-phalanx depth bump multipliers. */
  bump?: number[]
  tipWidth?: number
  tipHeight?: number
  saddle?: number | boolean
  rootBack?: number
  rootScale?: number
  rootAo?: number
}

/** Options for one ring of a finger cross-section. */
interface RingOpts {
  /** Segment index to clamp points against on the front side (-1 disables). */
  clampFront: number
  /** Segment index to clamp points against on the back side (-1 disables). */
  clampBack: number
  ao?: number
  /** Pad-side depth scale. */
  padScale?: number
  /** Back-side depth scale. */
  backScale?: number
  pad?: boolean
  patch?: boolean
  edge?: boolean
  saddle?: number | boolean
  stitch?: boolean
  scaleX?: number
  scaleY?: number
  /** Ambient-occlusion multiplier for the lower half of the ring. */
  lowerAo?: number
}

function buildFinger(spec: FingerSpec): Geo {
  const loft = new RingLoft(RING_SEGMENTS)
  const { base, jointQuats, len: lengths, rad: radii } = spec
  const pads = spec.pads || [1, 1, 0]
  const patchJoint = spec.patchJoint ?? 1
  const bumps = spec.bump || DEFAULT_BUMP
  const tipWidth = spec.tipWidth || 1
  const tipHeight = spec.tipHeight || 1
  // Joint positions and forward directions for the three phalanges.
  const joints: Vec3[] = []
  const forwardDirs: Vec3[] = []
  let cursor = new Vec3(base[0], base[1], base[2])
  for (let joint = 0; joint < 3; joint++) {
    joints.push(cursor.clone())
    forwardDirs.push(FORWARD_DIR.clone().applyQuaternion(jointQuats[joint + 1]))
    cursor.addScaledVector(forwardDirs[joint], lengths[joint])
  }
  const rootDir = FORWARD_DIR.clone().applyQuaternion(jointQuats[0])
  const segmentDir = (joint: number): Vec3 => (joint ? forwardDirs[joint - 1] : rootDir)
  // Bisector of the incoming and outgoing directions at each joint.
  const bisectors = [0, 1, 2].map((joint) =>
    new Vec3().copy(segmentDir(joint)).add(forwardDirs[joint]).normalize()
  )
  const alongSegment = (point: Vec3, joint: number): number =>
    (point.x - joints[joint].x) * bisectors[joint].x +
    (point.y - joints[joint].y) * bisectors[joint].y +
    (point.z - joints[joint].z) * bisectors[joint].z
  const clampToFront = (point: Vec3, joint: number): void => {
    const distance = alongSegment(point, joint)
    if (distance > 0) point.addScaledVector(segmentDir(joint), -distance / segmentDir(joint).dot(bisectors[joint]))
  }
  const clampToBack = (point: Vec3, joint: number): void => {
    const distance = alongSegment(point, joint)
    if (distance < 0) point.addScaledVector(forwardDirs[joint], -distance / forwardDirs[joint].dot(bisectors[joint]))
  }
  const ringPoint = new Vec3()
  const ringQuat = new Quat()
  const pushRing = (quat: Quat, origin: Vec3, radius: number, opts: RingOpts): void => {
    const padScale = opts.padScale || 1
    const backScale = opts.backScale || 1
    const ao = opts.ao || 1
    for (let ringIndex = 0; ringIndex < RING_SEGMENTS; ringIndex++) {
      const cos = Math.cos(RING_ANGLES[ringIndex])
      const sin = Math.sin(RING_ANGLES[ringIndex])
      const isOuterBand = ringIndex >= 1 && ringIndex <= 7
      const isPadBand = ringIndex >= 2 && ringIndex <= 6
      let x = radius * cos
      // The +sin side is the finger's inner (pad) side, -sin the back side.
      let y =
        sin > 0
          ? radius * 0.96 * sin * (isPadBand ? padScale : 1 + (padScale - 1) * 0.4)
          : radius * 0.98 * sin * backScale
      if (opts.pad && isPadBand) {
        x += cos * PAD_OFFSET
        y += sin * PAD_OFFSET
      }
      x *= opts.scaleX || 1
      y *= opts.scaleY || 1
      ringPoint.set(x, y, 0).applyQuaternion(quat).add(origin)
      if (opts.clampFront >= 0) clampToFront(ringPoint, opts.clampFront)
      if (opts.clampBack >= 0) clampToBack(ringPoint, opts.clampBack)
      let color: readonly [number, number, number] = isOuterBand
        ? COL_TAN_BRIGHT
        : ringIndex >= 10 && ringIndex <= 14
          ? COL_BROWN_MID
          : COL_TAN_MID
      let shade = ao
      if (opts.pad && isPadBand) color = COL_PAD_GREY
      else if (opts.patch && isPadBand) {
        color = COL_TAN_MID
        shade *= 0.9
      }
      if ((opts.pad && isOuterBand && !isPadBand) || (opts.edge && isOuterBand)) color = COL_TRIM_DARK
      if (opts.saddle && ringIndex >= 8) {
        color = COL_BROWN_MID
        shade *= 0.9
      }
      if (opts.stitch && isOuterBand) {
        color = COL_TAN_HIGHLIGHT
        shade *= 0.8
      }
      if (ringIndex === 0 || ringIndex === 8 || ringIndex === 9 || ringIndex === 15) shade *= 0.72
      if (ringIndex >= 9) shade *= opts.lowerAo || 1
      loft.pushVertex(ringPoint, color, shade)
    }
  }

  // Root cap (collapsed ring), then the root ring.
  pushRing(
    jointQuats[0],
    scratchVec.copy(joints[0]).addScaledVector(rootDir, -(spec.rootBack || 0.012) - 0.002),
    1e-5,
    { clampFront: 0, clampBack: -1, ao: spec.rootAo || 0.5 }
  )
  loft.weldLastRing()
  pushRing(
    jointQuats[0],
    scratchVec.copy(joints[0]).addScaledVector(rootDir, -(spec.rootBack || 0.012)),
    radii[0] * (spec.rootScale || 1),
    { clampFront: 0, clampBack: -1, ao: spec.rootAo || 0.5, saddle: spec.saddle }
  )
  for (let joint = 0; joint < 3; joint++) {
    // Four rings per phalanx interpolate between the joint orientations.
    for (let step = 0; step < 4; step++) {
      const t = step / 3
      ringQuat.slerpQuaternions(jointQuats[joint], jointQuats[joint + 1], t)
      pushRing(
        ringQuat,
        scratchVec
          .copy(joints[joint])
          .addScaledVector(step < 2 ? segmentDir(joint) : forwardDirs[joint], (step - 1.5) * 4e-4),
        radii[joint],
        {
          clampFront: t < 0.5 ? joint : -1,
          clampBack: t < 0.5 ? -1 : joint,
          padScale: 1 + bumps[joint] * (step === 0 || step === 3 ? 0.55 : 1),
          patch: joint === patchJoint,
          saddle: spec.saddle && joint < 2,
          scaleX: joint === 2 ? 1 + (tipWidth - 1) * 0.5 : 1,
          scaleY: joint === 2 ? 1 + (tipHeight - 1) * 0.5 : 1,
          ao: joint === 0 && !spec.rootAo ? 0.62 + 0.1 * step : 1,
          lowerAo: step === 1 || step === 2 ? 0.55 : 0.8,
        }
      )
    }
    if (joint < 2) {
      // Knuckle bulge rings at the joint between two phalanges.
      for (let step = 0; step < KNUCKLE_STEPS.length; step++) {
        const t = KNUCKLE_STEPS[step]
        const bulgeRadius =
          (radii[joint] + (radii[joint + 1] - radii[joint]) * t) * (1 - 0.06 * Math.sin(Math.PI * t))
        pushRing(
          jointQuats[joint + 1],
          scratchVec.copy(joints[joint]).addScaledVector(forwardDirs[joint], lengths[joint] * t),
          bulgeRadius,
          {
            clampFront: joint + 1,
            clampBack: joint,
            pad: !!pads[joint] && (step === 2 || step === 3),
            edge: !!pads[joint] && (step === 1 || step === 4),
            saddle: spec.saddle && joint === 0,
            ao: joint === 0 && !spec.rootAo ? 0.86 + 0.14 * smoothRange(0, 0.5, t) : 1,
          }
        )
      }
    } else {
      // Rounded fingertip cap.
      const tipRadius = radii[3]
      const tipStraight = lengths[2] - tipRadius
      pushRing(
        jointQuats[3],
        scratchVec.copy(joints[2]).addScaledVector(forwardDirs[2], lengths[2] * 0.2),
        radii[2] * 0.97,
        { clampFront: -1, clampBack: 2, stitch: true, scaleX: tipWidth, scaleY: tipHeight }
      )
      pushRing(
        jointQuats[3],
        scratchVec.copy(joints[2]).addScaledVector(forwardDirs[2], lengths[2] * 0.42),
        (radii[2] + tipRadius) * 0.5,
        { clampFront: -1, clampBack: 2, backScale: 1.08, scaleX: tipWidth, scaleY: tipHeight }
      )
      for (const angle of [0, 0.6, 1.05, 1.36]) {
        pushRing(
          jointQuats[3],
          scratchVec
            .copy(joints[2])
            .addScaledVector(forwardDirs[2], tipStraight + tipRadius * 1.08 * Math.sin(angle)),
          tipRadius * Math.cos(angle),
          { clampFront: -1, clampBack: -1, backScale: 1.06, scaleX: tipWidth, scaleY: tipHeight }
        )
      }
      pushRing(
        jointQuats[3],
        scratchVec.copy(joints[2]).addScaledVector(forwardDirs[2], tipStraight + tipRadius * 1.08),
        1e-5,
        { clampFront: -1, clampBack: -1 }
      )
      loft.weldLastRing()
    }
  }
  return loft.build()
}

/** Quaternion rotating around the +Y axis by `angle` radians. */
const quatAroundY = (angle: number): Quat => new Quat().setFromAxisAngle(new Vec3(0, 1, 0), angle)
/** Quaternion rotating around the +X axis by `angle` radians. */
const quatAroundX = (angle: number): Quat => new Quat().setFromAxisAngle(new Vec3(1, 0, 0), angle)

/**
 * Builds a finger from a base spec and a pose `[curl0, curl1, curl2, yaw]`
 * (radians; the first three curl the phalanges around X).
 */
function fingerFromPose(finger: FingerBase, pose: [number, number, number, number]): Geo {
  const jointQuats: Quat[] = [quatAroundY(pose[3] || 0)]
  for (let joint = 0; joint < 3; joint++) {
    jointQuats.push(jointQuats[joint].clone().multiply(quatAroundX(-pose[joint])))
  }
  return buildFinger({
    base: [finger.base[0], finger.base[1], finger.base[2]],
    jointQuats,
    len: finger.len,
    rad: finger.rad,
  })
}

/** Builds an orientation quaternion whose -Z axis points along `direction`. */
function quatFromDir(direction: Vec3, upHint: Vec3): Quat {
  const forward = direction.clone().negate()
  const right = new Vec3().crossVectors(upHint, forward)
  if (right.lengthSq() < 1e-6) right.set(1, 0, 0)
  right.normalize()
  const up = new Vec3().crossVectors(forward, right)
  return new Quat().setFromRotationMatrix(new Mat4().makeBasis(right, up, forward))
}

function buildThumb(thumbPoints: [number, number, number][]): Geo {
  const directions = thumbPoints.map((p) => new Vec3(p[0], p[1], p[2]).normalize())
  const upHint = new Vec3(-0.72, 0.69, 0)
  const jointQuats: Quat[] = []
  const spread = directions[2].clone().sub(directions[0])
  // Widen the thumb when its root-to-tip direction is nearly straight.
  if (spread.length() > 0.12) upHint.multiplyScalar(0.25).addScaledVector(spread.normalize(), -1)
  for (let joint = 0; joint < 3; joint++) jointQuats.push(quatFromDir(directions[joint], upHint))
  jointQuats.unshift(jointQuats[0].clone())
  return buildFinger({
    base: [-0.028, -0.007, -0.014],
    jointQuats,
    len: [0.044, 0.031, 0.026],
    rad: [0.0165, 0.0118, 0.011, 0.01],
    pads: [0, 1, 0],
    patchJoint: 2,
    bump: [0, 0.2, 0.2],
    tipWidth: 1.12,
    tipHeight: 0.86,
    saddle: 1,
    rootBack: 0.01,
    rootScale: 0.72,
    rootAo: 0.9,
  })
}

/** Palm mid-plane Z offset. */
const PALM_THICKNESS = 0.006
/** Z coordinate of the palm's curved centre line at height fraction `t` (0 = wrist, 1 = fingers). */
const palmCurveZ = (t: number): number => -0.0975 + 0.0125 * Math.pow((t + 0.008) / 0.04, 2)
/** Front surface Z of the palm at height fraction `t`. */
const palmFrontZ = (t: number): number => palmCurveZ(t) + 0.006
/** Half-width of the palm at height fraction `t`. */
const palmHalfWidth = (t: number): number => 0.029 + 0.014 * smoothRange(0.05, 0.85, t)
/** Half-thickness of the palm on its front (palm) side at `t`. */
const palmHalfThickness = (t: number): number => 0.0185 - 0.0065 * smoothRange(0.1, 1, t)
/** Half-thickness of the palm on its back side at `t` (slightly bulged). */
const palmBackThickness = (t: number): number =>
  0.0185 + 0.003 * Math.sin(Math.PI * clamp01(t * 1.6)) - 0.0055 * smoothRange(0.3, 1, t)

/** Thickness of the palm's inner surface at `(x, z)` in hand-local metres. */
function palmSurface(x: number, z: number): number {
  const t = clamp01((PALM_THICKNESS - z) / (PALM_THICKNESS - palmFrontZ(x)))
  const across = Math.min(0.999, Math.abs(x / palmHalfWidth(t)))
  return palmHalfThickness(t) * Math.pow(1 - Math.pow(across, 2.5), 0.4)
}

/** Thickness of the palm's back surface at `(x, z)`, including its central ridge. */
function palmBackSurface(x: number, z: number): number {
  const t = clamp01((PALM_THICKNESS - z) / (PALM_THICKNESS - palmFrontZ(x)))
  const halfWidth = palmHalfWidth(t)
  const across = Math.min(0.999, Math.abs(x / halfWidth))
  return (
    palmBackThickness(t) *
    Math.pow(1 - Math.pow(across, 2.5), 0.4) *
    (1 + 0.14 * Math.max(0, x / halfWidth) * Math.sin(Math.PI * t))
  )
}

function buildPalm(): Geo {
  const loft = new RingLoft(24)
  const point = new Vec3()
  // Ring stations: `[t along palm, z offset, thickness scale, width scale]`.
  const stations: [number, number, number, number][] = [
    [0, 0, 1, 1],
    [0.1, 0, 1, 1],
    [0.22, 0, 1, 1],
    [0.36, 0, 1, 1],
    [0.5, 0, 1, 1],
    [0.64, 0, 1, 1],
    [0.77, 0, 1, 1],
    [0.89, 0, 1, 1],
    [1, 0, 1, 1],
    [1, -0.005, 0.8, 1],
    [1, -0.009, 0.45, 0.985],
    [1, -0.0105, 0.04, 0.97],
  ]
  for (const [t, zOffset, thicknessScale, widthScale] of stations) {
    const halfWidth = palmHalfWidth(t) * widthScale
    const halfThickness = palmHalfThickness(t) * thicknessScale
    const halfBack = palmBackThickness(t) * thicknessScale
    for (let segment = 0; segment < 24; segment++) {
      const angle = ((segment + 0.5) / 24) * Math.PI * 2
      const cos = Math.cos(angle)
      const sin = Math.sin(angle)
      const x = halfWidth * signedPow(cos, 0.8)
      const y =
        sin >= 0
          ? halfThickness * signedPow(sin, 0.8)
          : halfBack * signedPow(sin, 0.8) * (1 + 0.14 * Math.max(0, x / halfWidth) * Math.sin(Math.PI * t))
      point.set(x, y, PALM_THICKNESS + (palmFrontZ(x) - PALM_THICKNESS) * t + zOffset)
      let color: readonly [number, number, number] =
        sin > 0.3 ? COL_TAN_BRIGHT : sin < -0.3 ? COL_BROWN_MID : COL_TAN_MID
      let shade = 1
      if (t === 0.1 && sin > 0.3) {
        color = COL_TAN_HIGHLIGHT
        shade = 0.75
      }
      if (zOffset < 0) {
        color = COL_TAN_MID
        shade = 0.7 + zOffset * 30
      }
      if (sin < -0.3) shade *= 0.82 + 0.18 * Math.abs(cos)
      loft.pushVertex(point, color, shade)
    }
  }
  return loft.build()
}

/** Builds the web of skin between thumb and index finger. */
function buildWeb(thumbDir: Vec3): Geo {
  const loft = new RingLoft(12)
  const point = new Vec3()
  const a = new Vec3()
  const b = new Vec3()
  const axis = new Vec3()
  const side = new Vec3()
  const along = new Vec3(thumbDir.x, thumbDir.y, thumbDir.z - 1).normalize()
  const stations = [-0.12, 0, 0.2, 0.4, 0.6, 0.78, 0.9]
  for (let i = 0; i < stations.length; i++) {
    const t = stations[i]
    const isCap = i === 0 || i === stations.length - 1
    a.set(-0.028, -0.007, -0.014).addScaledVector(thumbDir, 0.044 * t)
    b.set(-0.03, -0.003, -0.022 - 0.06 * t)
    axis.copy(a).sub(b)
    const halfWidth = axis.length() * 0.5 + 0.005
    axis.normalize()
    side.crossVectors(axis, along).normalize()
    const halfThickness = isCap ? 1e-5 : 0.0085 * (1 - 0.55 * t)
    const halfSpan = isCap ? 1e-5 : halfWidth * (1 - 0.3 * t * t)
    for (let segment = 0; segment < 12; segment++) {
      const angle = ((segment + 0.5) / 12) * Math.PI * 2
      const cos = Math.cos(angle)
      const sin = Math.sin(angle)
      point
        .copy(a)
        .add(b)
        .multiplyScalar(0.5)
        .addScaledVector(axis, cos * halfSpan)
        .addScaledVector(side, sin * halfThickness)
      const underside = side.y * sin < 0
      loft.pushVertex(point, underside ? COL_BROWN_MID : COL_TAN_BRIGHT, underside ? 0.85 : 0.92)
    }
    if (isCap) loft.weldLastRing()
  }
  const geo = loft.build()
  const vertices = geo.vertices
  const indices = geo.indices!
  // Flip the winding if the mesh faces inward (signed volume test).
  let volume = 0
  for (let i = 0; i < indices.length; i += 3) {
    a.fromArray(vertices, indices[i] * 3)
    b.fromArray(vertices, indices[i + 1] * 3)
    point.fromArray(vertices, indices[i + 2] * 3)
    const cross = new Vec3().crossVectors(b, point)
    volume += a.dot(cross)
  }
  if (volume < 0) {
    for (let i = 0; i < indices.length; i += 3) {
      const tmp = indices[i + 1]
      indices[i + 1] = indices[i + 2]
      indices[i + 2] = tmp
    }
    computeVertexNormals(geo)
  }
  return geo
}

/** Mirrors a geometry across the X axis and flips triangle winding to match. */
function mirrorGeo(geo: Geo): Geo {
  const vertices = geo.vertices
  for (let i = 0; i < vertices.length; i += 3) vertices[i] = -vertices[i]
  if (!geo.indices) {
    const count = vertices.length / 3
    geo.indices = Array.from({ length: count }, (_, i) => i)
  }
  const indices = geo.indices
  for (let i = 0; i < indices.length; i += 3) {
    const tmp = indices[i + 1]
    indices[i + 1] = indices[i + 2]
    indices[i + 2] = tmp
  }
  computeVertexNormals(geo)
  return geo
}

/** Options for building one gloved hand. */
export interface HandOptions {
  /** Mirror the hand for the left side. */
  mirror?: boolean
  /** Finger poses `[curl0, curl1, curl2, yaw]` for index, middle, ring and pinky. */
  fingers: [number, number, number, number][]
  /** Optional alternative poses for the index finger (trigger finger morph). */
  indexPoses?: [number, number, number, number][]
  /** Thumb directions (root, mid, tip) in hand-local space. */
  thumb: [number, number, number][]
  /** Forearm direction in hand-local space. */
  forearm: [number, number, number]
  /** Extra sleeve length (metres). */
  sleeve?: number
}

/** Resulting hand geometry pieces. */
export interface HandParts {
  /** Merged palm, fingers, thumb and sleeve mesh. */
  fabric: Geo
  /** Alternative index-finger geometries, or null. */
  index: Geo[] | null
  /** Knuckle position used to attach accessories. */
  knuckle: [number, number, number]
}

/**
 * Builds one gloved hand (palm, fingers, thumb, web, cuff and sleeve) with the
 * original HDR vertex colours.
 *
 * @param options Hand pose and sleeve options
 * @returns Merged fabric geometry plus optional trigger-finger morph targets
 */
export function buildHand(options: HandOptions): HandParts {
  const geos: Geo[] = []
  const addGeo = (geo: Geo): Geo => {
    geos.push(geo)
    return geo
  }

  addGeo(buildPalm())

  {
    // Back-of-hand panel with a subtle knuckle bulge and recessed border.
    const gridU: number[] = []
    for (let i = 0; i <= 30; i++) gridU.push(-1 + i / 15)
    addGeo(
      gridSurface(gridU, [-1, -0.9, -0.5, 0, 0.5, 0.9, 1], (u, v, out) => {
        const z = -5e-4 + u * 0.0405
        const baseZ = palmCurveZ(z) + 0.0045 - v * 0.011
        const fade = Math.min(edgeFade(u), edgeFade(v))
        let knuckle = 0
        for (let finger = 0; finger < 4; finger++) {
          const dist = (z - FINGER_BASES[finger].base[0]) / 0.0058
          knuckle += (finger === 3 ? 0.8 : 1) * Math.exp(-dist * dist)
        }
        knuckle = Math.min(1, knuckle) * (1 - 0.55 * v * v)
        out.set(
          z,
          palmSurface(z, baseZ) + (fade < 0 ? (v > 0.95 ? -0.008 : -0.003) : (0.0016 + 0.006 * knuckle) * fade),
          baseZ
        )
        const shade = fade < 0 ? 0.6 : 0.85 + 1.3 * knuckle
        return [COL_PALM_SHADOW[0] * shade, COL_PALM_SHADOW[1] * shade, COL_PALM_SHADOW[2] * shade] as const
      })
    )
  }

  // Three finger-base crease pads on the palm.
  for (let i = 0; i < 3; i++) {
    addGeo(patch(0.001, -0.034 - i * 0.015, 0.023 + i * 0.0025, 0.0052, 0.0019, COL_PAD_GREY, palmSurface))
  }
  // Stitched seam across the palm and the back-of-hand pad.
  addGeo(
    patch(
      0,
      -0.0225,
      0.027,
      0.0013,
      9e-4,
      COL_TAN_HIGHLIGHT.map((c) => c * 0.8) as [number, number, number],
      palmSurface,
      null,
      false,
      DEFAULT_GRID,
      [-1, 0, 1].map((c) => c * 0.9)
    )
  )
  addGeo(patch(0.013, -0.03, 0.0135, 0.017, 0.0017, COL_PAD_GREY, palmBackSurface, null, true))

  const indexFingers: Geo[] = []
  for (let finger = 0; finger < 4; finger++) {
    if (finger === 0 && options.indexPoses) {
      for (const pose of options.indexPoses) indexFingers.push(fingerFromPose(FINGER_BASES[0], pose))
      continue
    }
    addGeo(fingerFromPose(FINGER_BASES[finger], options.fingers[finger]))
  }

  addGeo(buildThumb(options.thumb))
  addGeo(
    buildWeb(new Vec3(options.thumb[0][0], options.thumb[0][1], options.thumb[0][2]).normalize())
  )

  // Sleeve bends around a pivot near the wrist so the forearm can point anywhere.
  const forearmDir = new Vec3(options.forearm[0], options.forearm[1], options.forearm[2]).normalize()
  const sleeveLength = options.sleeve || 0.36
  const wristPivotZ = 0.022
  const forearmQuat = new Quat().setFromUnitVectors(new Vec3(0, 0, 1), forearmDir)
  const identityQuat = new Quat()
  const bendQuat = new Quat()
  const bendSleeve = (point: Vec3): Vec3 => {
    bendQuat.slerpQuaternions(identityQuat, forearmQuat, smoothRange(0.002, 0.042, point.z))
    point.z -= wristPivotZ
    point.applyQuaternion(bendQuat)
    point.z += wristPivotZ
    return point
  }

  {
    // Cuff: a short sleeve ring with dark trim and tan fabric bands.
    const loft = new RingLoft(24)
    const scratch = new Vec3()
    const stations: [number, number, readonly [number, number, number], number][] = [
      [-0.0085, -0.0015, COL_CUFF_DARK, 0.6],
      [-0.009, 0.0022, COL_CUFF_DARK, 1.3],
      [-0.006, 0.0026, COL_CUFF_DARK, 1.3],
      [-0.0052, 0.002, COL_CUFF_TAN, 0.75],
      [0.004, 0.0014, COL_CUFF_TAN, 1],
      [0.011, 0.0016, COL_CUFF_TAN, 0.7],
      [0.0122, 0.003, COL_CUFF_DARK, 1.2],
      [0.0305, 0.0032, COL_CUFF_DARK, 1.2],
      [0.0317, 0.0018, COL_CUFF_TAN, 0.7],
      [0.04, 0.002, COL_CUFF_TAN, 1],
      [0.054, 0.0024, COL_CUFF_TAN, 1],
      [0.058, 0.0026, COL_TAN_HIGHLIGHT, 0.7],
      [0.058, -0.004, COL_CUFF_TAN, 0.4],
    ]
    for (const [z, offset, color, shade] of stations) {
      for (let segment = 0; segment < 24; segment++) {
        const angle = ((segment + 0.5) / 24) * Math.PI * 2
        const sin = Math.sin(angle)
        loft.pushVertex(
          bendSleeve(
            scratch.set(
              (0.0296 + offset) * signedPow(Math.cos(angle), 0.8),
              (sin >= 0 ? 0.0185 + offset : 0.0204 + offset) * signedPow(sin, 0.8),
              z
            )
          ),
          color,
          shade
        )
      }
    }
    addGeo(loft.build(true))
  }

  // Cuff top pad and the orange thumb stripe.
  addGeo(
    patch(
      0.009,
      0.0215,
      0.0135,
      0.0076,
      0.0017,
      (u) => (u > 0.55 ? (COL_TAN_HIGHLIGHT.map((c) => c * 0.75) as [number, number, number]) : [9, 9, 9.6]),
      (u) => 0.0217 * Math.pow(1 - Math.pow(Math.min(0.999, Math.abs(u / 0.0328)), 2.5), 0.4),
      bendSleeve
    )
  )
  addGeo(patch(0.003, 0.004, 0.0065, 0.0115, 0.0022, COL_THUMB_ORANGE, () => 0.022, bendSleeve, true))

  {
    // Sleeve: rings sampled around the forearm with procedural wrinkles,
    // a white/orange stripe near the cuff and a tapered closed end.
    const anglesDeg: number[] = []
    for (let i = 0; i < 24; i++) {
      anglesDeg.push(i * 15)
      if (i === 4 || i === 16) anglesDeg.push(i * 15 + 11.5)
      if (i === 5 || i === 17) anglesDeg.push(i * 15 + 3.5)
    }
    anglesDeg.sort((a, b) => a - b)
    const ringSize = anglesDeg.length
    const seamA = anglesDeg.indexOf(75)
    const seamB = anglesDeg.indexOf(255)
    const loft = new RingLoft(ringSize)
    const point = new Vec3()
    const sleeveEndZ = 0.04 + sleeveLength
    const profile: [number, number][] = [
      [0.0415, 0],
      [0.04, 1],
      [0.044, 2],
      [0.049, 3],
      [0.055, 3],
      [0.061, 3],
      [0.0655, 4],
      [0.0685, 5],
    ]
    const stripeHeights = [0.1415, 0.143, 0.157, 0.1582, 0.1662, 0.1674, 0.181, 0.1825]
    const heights = stripeHeights.slice()
    const wrinkleSteps = Math.ceil((sleeveEndZ - 0.074) / 0.0052)
    for (let i = 0; i <= wrinkleSteps; i++) {
      const h = 0.074 + ((sleeveEndZ - 0.074) * i) / wrinkleSteps
      if (!stripeHeights.some((s) => Math.abs(s - h) < 0.0016)) heights.push(h)
    }
    heights.sort((a, b) => a - b)
    for (const h of heights) profile.push([h, 6])
    let vertexCounter = 0
    for (const [z, kind] of profile) {
      for (let segment = 0; segment < ringSize; segment++) {
        const angle = (anglesDeg[segment] * Math.PI) / 180
        let radius: number
        let shade = 1
        let color: readonly [number, number, number] = COL_SLEEVE_BLUE
        if (kind === 0) {
          radius = 0.0292
          shade = 0.4
        } else if (kind === 1) {
          radius = 0.0372
          shade = 1.15
        } else if (kind === 2) {
          radius = 0.0377
          shade = 1.1
        } else if (kind === 3) {
          // Ribbed cuff seam.
          const rib = Math.cos(angle * 12)
          radius = 0.0368 + 0.0012 * rib
          shade = 0.62 + 0.26 * rib
        } else if (kind === 4) {
          radius = 0.0356
          shade = 0.55
        } else if (kind === 5) {
          radius = 0.038
          shade = 0.9
        } else {
          // Cloth folds: two sinusoidal wrinkle fields plus a fine cross-weave.
          const along = (z - 0.0685) / (sleeveEndZ - 0.0685)
          const foldAmp = 0.0048 * Math.exp(-Math.pow((along - 0.13) / 0.11, 2))
          const foldB = 0.0048 * smoothRange(0.62, 0.85, along)
          const foldA =
            Math.pow(
              Math.abs(
                Math.sin(
                  (Math.PI * z) / 0.027 + 1.7 * Math.sin(angle + 0.5) + 0.8 * Math.sin(2 * angle + 1.3)
                )
              ),
              0.6
            ) *
              2 -
            1.25
          const foldC =
            Math.pow(
              Math.abs(
                Math.sin((Math.PI * z) / 0.034 + 1.9 * Math.sin(angle - 0.8) + 0.7 * Math.sin(2 * angle))
              ),
              0.6
            ) *
              2 -
            1.25
          const weave = Math.sin(z * 40 + 2 * Math.sin(angle * 2 + 1)) + 0.6 * Math.sin(3 * angle + z * 25)
          radius =
            0.0405 +
            0.012 * Math.pow(along, 0.85) +
            0.0025 * Math.exp(-Math.pow((z - 0.082) / 0.012, 2)) +
            foldAmp * foldA +
            foldB * foldC +
            0.0016 * weave
          shade =
            0.78 +
            0.26 * smoothRange(-1.1, 0.5, (foldAmp * foldA + foldB * foldC) / (foldAmp + foldB + 8e-4)) +
            0.04 * weave
          const noise = hash1(vertexCounter)
          if (z > 0.1575 && z < 0.167) {
            color = COL_CUFF_WHITE
            shade *= 0.85 + 0.25 * noise
          } else if (z > 0.1425 && z < 0.1815) {
            color = COL_CUFF_ORANGE
            shade *= 0.78 + 0.3 * noise
          }
        }
        if (kind > 0) {
          // Raised seam ridges with darkened neighbours.
          if (segment === seamA || segment === seamB) {
            radius += 0.0019
            shade *= 1.3
          } else if (Math.abs(segment - seamA) === 1 || Math.abs(segment - seamB) === 1) {
            shade *= 0.52
          }
        }
        point.set(Math.cos(angle) * radius, Math.sin(angle) * radius * 0.84, z)
        loft.pushVertex(point, color, shade)
        vertexCounter++
      }
    }
    for (let segment = 0; segment < ringSize; segment++) {
      loft.pushVertex(point.set(0, 0, sleeveEndZ + 0.006), COL_SLEEVE_BLUE, 0.3)
    }
    loft.weldLastRing()
    const sleeveGeo = loft.build(true)
    // Apply the wrist-pivot bend matrix to the sleeve mesh.
    const bendMatrix = new Mat4()
      .makeTranslation(0, 0, wristPivotZ)
      .multiply(new Mat4().makeRotationFromQuaternion(forearmQuat))
      .multiply(new Mat4().makeTranslation(0, 0, -wristPivotZ))
    const sleeveVertices = sleeveGeo.vertices
    const m = bendMatrix.elements
    for (let i = 0; i < sleeveVertices.length; i += 3) {
      const px = sleeveVertices[i]
      const py = sleeveVertices[i + 1]
      const pz = sleeveVertices[i + 2]
      sleeveVertices[i] = m[0] * px + m[4] * py + m[8] * pz + m[12]
      sleeveVertices[i + 1] = m[1] * px + m[5] * py + m[9] * pz + m[13]
      sleeveVertices[i + 2] = m[2] * px + m[6] * py + m[10] * pz + m[14]
    }
    if (sleeveGeo.normals) {
      const normals = sleeveGeo.normals
      for (let i = 0; i < normals.length; i += 3) {
        const px = normals[i]
        const py = normals[i + 1]
        const pz = normals[i + 2]
        const tx = m[0] * px + m[4] * py + m[8] * pz
        const ty = m[1] * px + m[5] * py + m[9] * pz
        const tz = m[2] * px + m[6] * py + m[10] * pz
        const len = Math.hypot(tx, ty, tz) || 1
        normals[i] = tx / len
        normals[i + 1] = ty / len
        normals[i + 2] = tz / len
      }
    }
    addGeo(sleeveGeo)
  }

  const fabric = mergeGeos(geos)
  applyWorldUV(fabric)
  const index = indexFingers.length ? indexFingers : null
  if (index) {
    for (const geo of index) applyWorldUV(geo)
  }
  const knuckle: [number, number, number] = [
    FINGER_BASES[0].base[0],
    FINGER_BASES[0].base[1],
    FINGER_BASES[0].base[2],
  ]
  if (options.mirror) {
    mirrorGeo(fabric)
    if (index) index.forEach(mirrorGeo)
    knuckle[0] *= -1
    applyWorldUV(fabric)
    if (index) index.forEach(applyWorldUV)
  }
  return { fabric, index, knuckle }
}
