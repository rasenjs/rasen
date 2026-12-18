/**
 * Minimal vector / quaternion / matrix math for the weapon rig.
 *
 * Mirrors the subset of three.js math the original weapon code uses so the
 * geometry builders and animation keyframes can be ported directly.
 */

/** Minimal 2D vector used by the geometry builders. */
export class Vec2 {
  x: number
  y: number

  constructor(x = 0, y = 0) {
    this.x = x
    this.y = y
  }

  clone(): Vec2 {
    return new Vec2(this.x, this.y)
  }
}

/** Minimal 3D vector (three.js-compatible method names). */
export class Vec3 {
  x: number
  y: number
  z: number

  constructor(x = 0, y = 0, z = 0) {
    this.x = x
    this.y = y
    this.z = z
  }

  set(x: number, y: number, z: number): this {
    this.x = x
    this.y = y
    this.z = z
    return this
  }

  copy(v: Vec3): this {
    this.x = v.x
    this.y = v.y
    this.z = v.z
    return this
  }

  clone(): Vec3 {
    return new Vec3(this.x, this.y, this.z)
  }

  fromArray(a: ArrayLike<number>, offset = 0): this {
    this.x = a[offset]
    this.y = a[offset + 1]
    this.z = a[offset + 2]
    return this
  }

  add(v: Vec3): this {
    this.x += v.x
    this.y += v.y
    this.z += v.z
    return this
  }

  sub(v: Vec3): this {
    this.x -= v.x
    this.y -= v.y
    this.z -= v.z
    return this
  }

  addScaledVector(v: Vec3, s: number): this {
    this.x += v.x * s
    this.y += v.y * s
    this.z += v.z * s
    return this
  }

  multiplyScalar(s: number): this {
    this.x *= s
    this.y *= s
    this.z *= s
    return this
  }

  negate(): this {
    this.x = -this.x
    this.y = -this.y
    this.z = -this.z
    return this
  }

  lengthSq(): number {
    return this.x * this.x + this.y * this.y + this.z * this.z
  }

  length(): number {
    return Math.sqrt(this.lengthSq())
  }

  normalize(): this {
    const len = this.length() || 1
    this.x /= len
    this.y /= len
    this.z /= len
    return this
  }

  dot(v: Vec3): number {
    return this.x * v.x + this.y * v.y + this.z * v.z
  }

  crossVectors(a: Vec3, b: Vec3): this {
    const ax = a.x
    const ay = a.y
    const az = a.z
    const bx = b.x
    const by = b.y
    const bz = b.z
    this.x = ay * bz - az * by
    this.y = az * bx - ax * bz
    this.z = ax * by - ay * bx
    return this
  }

  lerp(v: Vec3, t: number): this {
    this.x += (v.x - this.x) * t
    this.y += (v.y - this.y) * t
    this.z += (v.z - this.z) * t
    return this
  }

  applyQuaternion(q: Quat): this {
    const x = this.x
    const y = this.y
    const z = this.z
    const qx = q.x
    const qy = q.y
    const qz = q.z
    const qw = q.w
    const ix = qw * x + qy * z - qz * y
    const iy = qw * y + qz * x - qx * z
    const iz = qw * z + qx * y - qy * x
    const iw = -qx * x - qy * y - qz * z
    this.x = ix * qw + iw * -qx + iy * -qz - iz * -qy
    this.y = iy * qw + iw * -qy + iz * -qx - ix * -qz
    this.z = iz * qw + iw * -qz + ix * -qy - iy * -qx
    return this
  }

  applyMatrix4(m: Mat4): this {
    const e = m.elements
    const x = this.x
    const y = this.y
    const z = this.z
    const w = 1 / (e[3] * x + e[7] * y + e[11] * z + e[15])
    this.x = (e[0] * x + e[4] * y + e[8] * z + e[12]) * w
    this.y = (e[1] * x + e[5] * y + e[9] * z + e[13]) * w
    this.z = (e[2] * x + e[6] * y + e[10] * z + e[14]) * w
    return this
  }
}

/** Unit quaternion with three.js-compatible helpers. */
export class Quat {
  x: number
  y: number
  z: number
  w: number

  constructor(x = 0, y = 0, z = 0, w = 1) {
    this.x = x
    this.y = y
    this.z = z
    this.w = w
  }

  set(x: number, y: number, z: number, w: number): this {
    this.x = x
    this.y = y
    this.z = z
    this.w = w
    return this
  }

  copy(q: Quat): this {
    this.x = q.x
    this.y = q.y
    this.z = q.z
    this.w = q.w
    return this
  }

  clone(): Quat {
    return new Quat(this.x, this.y, this.z, this.w)
  }

  identity(): this {
    this.x = 0
    this.y = 0
    this.z = 0
    this.w = 1
    return this
  }

  setFromEuler(x: number, y: number, z: number, order = 'XYZ'): this {
    const c1 = Math.cos(x / 2)
    const c2 = Math.cos(y / 2)
    const c3 = Math.cos(z / 2)
    const s1 = Math.sin(x / 2)
    const s2 = Math.sin(y / 2)
    const s3 = Math.sin(z / 2)
    switch (order) {
      case 'YXZ':
        this.x = s1 * c2 * c3 + c1 * s2 * s3
        this.y = c1 * s2 * c3 - s1 * c2 * s3
        this.z = c1 * c2 * s3 - s1 * s2 * c3
        this.w = c1 * c2 * c3 + s1 * s2 * s3
        break
      case 'ZXY':
        this.x = s1 * c2 * c3 - c1 * s2 * s3
        this.y = c1 * s2 * c3 + s1 * c2 * s3
        this.z = c1 * c2 * s3 + s1 * s2 * c3
        this.w = c1 * c2 * c3 - s1 * s2 * s3
        break
      case 'ZYX':
        this.x = s1 * c2 * c3 - c1 * s2 * s3
        this.y = c1 * s2 * c3 + s1 * c2 * s3
        this.z = c1 * c2 * s3 - s1 * s2 * c3
        this.w = c1 * c2 * c3 + s1 * s2 * s3
        break
      case 'YZX':
        this.x = s1 * c2 * c3 + c1 * s2 * s3
        this.y = c1 * s2 * c3 + s1 * c2 * s3
        this.z = c1 * c2 * s3 - s1 * s2 * c3
        this.w = c1 * c2 * c3 - s1 * s2 * s3
        break
      case 'XZY':
        this.x = s1 * c2 * c3 - c1 * s2 * s3
        this.y = c1 * s2 * c3 - s1 * c2 * s3
        this.z = c1 * c2 * s3 + s1 * s2 * c3
        this.w = c1 * c2 * c3 + s1 * s2 * s3
        break
      default:
        this.x = s1 * c2 * c3 + c1 * s2 * s3
        this.y = c1 * s2 * c3 - s1 * c2 * s3
        this.z = c1 * c2 * s3 + s1 * s2 * c3
        this.w = c1 * c2 * c3 - s1 * s2 * s3
        break
    }
    return this
  }

  setFromAxisAngle(axis: Vec3, angle: number): this {
    const half = angle / 2
    const s = Math.sin(half)
    this.x = axis.x * s
    this.y = axis.y * s
    this.z = axis.z * s
    this.w = Math.cos(half)
    return this
  }

  setFromRotationMatrix(m: Mat4): this {
    const elements = m.elements
    const m11 = elements[0]
    const m12 = elements[4]
    const m13 = elements[8]
    const m21 = elements[1]
    const m22 = elements[5]
    const m23 = elements[9]
    const m31 = elements[2]
    const m32 = elements[6]
    const m33 = elements[10]
    const trace = m11 + m22 + m33
    if (trace > 0) {
      const s = 0.5 / Math.sqrt(trace + 1.0)
      this.w = 0.25 / s
      this.x = (m32 - m23) * s
      this.y = (m13 - m31) * s
      this.z = (m21 - m12) * s
    } else if (m11 > m22 && m11 > m33) {
      const s = 2.0 * Math.sqrt(1.0 + m11 - m22 - m33)
      this.w = (m32 - m23) / s
      this.x = 0.25 * s
      this.y = (m12 + m21) / s
      this.z = (m13 + m31) / s
    } else if (m22 > m33) {
      const s = 2.0 * Math.sqrt(1.0 + m22 - m11 - m33)
      this.w = (m13 - m31) / s
      this.x = (m12 + m21) / s
      this.y = 0.25 * s
      this.z = (m23 + m32) / s
    } else {
      const s = 2.0 * Math.sqrt(1.0 + m33 - m11 - m22)
      this.w = (m21 - m12) / s
      this.x = (m13 + m31) / s
      this.y = (m23 + m32) / s
      this.z = 0.25 * s
    }
    return this
  }

  setFromUnitVectors(vFrom: Vec3, vTo: Vec3): this {
    let r = vFrom.dot(vTo) + 1
    if (r < Number.EPSILON) {
      r = 0
      if (Math.abs(vFrom.x) > Math.abs(vFrom.z)) {
        this.x = -vFrom.y
        this.y = vFrom.x
        this.z = 0
        this.w = r
      } else {
        this.x = 0
        this.y = -vFrom.z
        this.z = vFrom.y
        this.w = r
      }
    } else {
      this.x = vFrom.y * vTo.z - vFrom.z * vTo.y
      this.y = vFrom.z * vTo.x - vFrom.x * vTo.z
      this.z = vFrom.x * vTo.y - vFrom.y * vTo.x
      this.w = r
    }
    return this.normalize()
  }

  multiply(q: Quat): this {
    return this.multiplyQuaternions(this, q)
  }

  premultiply(q: Quat): this {
    return this.multiplyQuaternions(q, this)
  }

  multiplyQuaternions(a: Quat, b: Quat): this {
    const qax = a.x
    const qay = a.y
    const qaz = a.z
    const qaw = a.w
    const qbx = b.x
    const qby = b.y
    const qbz = b.z
    const qbw = b.w
    this.x = qax * qbw + qaw * qbx + qay * qbz - qaz * qby
    this.y = qay * qbw + qaw * qby + qaz * qbx - qax * qbz
    this.z = qaz * qbw + qaw * qbz + qax * qby - qay * qbx
    this.w = qaw * qbw - qax * qbx - qay * qby - qaz * qbz
    return this
  }

  invert(): this {
    const dot = this.x * this.x + this.y * this.y + this.z * this.z + this.w * this.w
    const inv = dot > 0 ? 1 / dot : 0
    this.x = -this.x * inv
    this.y = -this.y * inv
    this.z = -this.z * inv
    this.w = this.w * inv
    return this
  }

  normalize(): this {
    const len = Math.hypot(this.x, this.y, this.z, this.w) || 1
    this.x /= len
    this.y /= len
    this.z /= len
    this.w /= len
    return this
  }

  slerp(qb: Quat, t: number): this {
    return this.slerpQuaternions(this, qb, t)
  }

  slerpQuaternions(qa: Quat, qb: Quat, t: number): this {
    if (t === 0) return this.copy(qa)
    if (t === 1) return this.copy(qb)
    const x = qa.x
    const y = qa.y
    const z = qa.z
    const w = qa.w
    let cosHalfTheta = w * qb.w + x * qb.x + y * qb.y + z * qb.z
    let qbx = qb.x
    let qby = qb.y
    let qbz = qb.z
    let qbw = qb.w
    if (cosHalfTheta < 0) {
      this.w = -qbw
      this.x = -qbx
      this.y = -qby
      this.z = -qbz
      cosHalfTheta = -cosHalfTheta
    } else {
      this.copy(qb)
    }
    if (cosHalfTheta >= 1.0) {
      this.w = w
      this.x = x
      this.y = y
      this.z = z
      return this
    }
    const sqrSinHalfTheta = 1.0 - cosHalfTheta * cosHalfTheta
    if (sqrSinHalfTheta <= Number.EPSILON) {
      const s = 1 - t
      this.w = s * w + t * this.w
      this.x = s * x + t * this.x
      this.y = s * y + t * this.y
      this.z = s * z + t * this.z
      return this.normalize()
    }
    const sinHalfTheta = Math.sqrt(sqrSinHalfTheta)
    const halfTheta = Math.atan2(sinHalfTheta, cosHalfTheta)
    const ratioA = Math.sin((1 - t) * halfTheta) / sinHalfTheta
    const ratioB = Math.sin(t * halfTheta) / sinHalfTheta
    this.w = w * ratioA + this.w * ratioB
    this.x = x * ratioA + this.x * ratioB
    this.y = y * ratioA + this.y * ratioB
    this.z = z * ratioA + this.z * ratioB
    return this
  }
}

/** 4x4 column-major matrix stored as a `Float32Array(16)`. */
export class Mat4 {
  elements: Float32Array

  constructor(elements?: ArrayLike<number>) {
    this.elements = new Float32Array(16)
    if (elements) this.elements.set(elements)
    else this.identity()
  }

  identity(): this {
    const e = this.elements
    e[0] = 1; e[4] = 0; e[8] = 0; e[12] = 0
    e[1] = 0; e[5] = 1; e[9] = 0; e[13] = 0
    e[2] = 0; e[6] = 0; e[10] = 1; e[14] = 0
    e[3] = 0; e[7] = 0; e[11] = 0; e[15] = 1
    return this
  }

  copy(m: Mat4): this {
    this.elements.set(m.elements)
    return this
  }

  clone(): Mat4 {
    return new Mat4(this.elements)
  }

  makeTranslation(x: number, y: number, z: number): this {
    this.identity()
    this.elements[12] = x
    this.elements[13] = y
    this.elements[14] = z
    return this
  }

  makeRotationFromQuaternion(q: Quat): this {
    return this.compose(new Vec3(0, 0, 0), q, new Vec3(1, 1, 1))
  }

  makeRotationFromEuler(x: number, y: number, z: number, order = 'XYZ'): this {
    const q = new Quat().setFromEuler(x, y, z, order)
    return this.makeRotationFromQuaternion(q)
  }

  makeBasis(xAxis: Vec3, yAxis: Vec3, zAxis: Vec3): this {
    const e = this.elements
    e[0] = xAxis.x; e[4] = yAxis.x; e[8] = zAxis.x; e[12] = 0
    e[1] = xAxis.y; e[5] = yAxis.y; e[9] = zAxis.y; e[13] = 0
    e[2] = xAxis.z; e[6] = yAxis.z; e[10] = zAxis.z; e[14] = 0
    e[3] = 0; e[7] = 0; e[11] = 0; e[15] = 1
    return this
  }

  compose(position: Vec3, quaternion: Quat, scale: Vec3): this {
    const elements = this.elements
    const x = quaternion.x
    const y = quaternion.y
    const z = quaternion.z
    const w = quaternion.w
    const x2 = x + x
    const y2 = y + y
    const z2 = z + z
    const xx = x * x2
    const xy = x * y2
    const xz = x * z2
    const yy = y * y2
    const yz = y * z2
    const zz = z * z2
    const wx = w * x2
    const wy = w * y2
    const wz = w * z2
    const sx = scale.x
    const sy = scale.y
    const sz = scale.z
    elements[0] = (1 - (yy + zz)) * sx
    elements[1] = (xy + wz) * sx
    elements[2] = (xz - wy) * sx
    elements[3] = 0
    elements[4] = (xy - wz) * sy
    elements[5] = (1 - (xx + zz)) * sy
    elements[6] = (yz + wx) * sy
    elements[7] = 0
    elements[8] = (xz + wy) * sz
    elements[9] = (yz - wx) * sz
    elements[10] = (1 - (xx + yy)) * sz
    elements[11] = 0
    elements[12] = position.x
    elements[13] = position.y
    elements[14] = position.z
    elements[15] = 1
    return this
  }

  multiply(m: Mat4): this {
    return this.multiplyMatrices(this, m)
  }

  premultiply(m: Mat4): this {
    return this.multiplyMatrices(m, this)
  }

  multiplyMatrices(a: Mat4, b: Mat4): this {
    const ae = a.elements
    const be = b.elements
    const elements = this.elements
    const a11 = ae[0], a12 = ae[4], a13 = ae[8], a14 = ae[12]
    const a21 = ae[1], a22 = ae[5], a23 = ae[9], a24 = ae[13]
    const a31 = ae[2], a32 = ae[6], a33 = ae[10], a34 = ae[14]
    const a41 = ae[3], a42 = ae[7], a43 = ae[11], a44 = ae[15]
    const b11 = be[0], b12 = be[4], b13 = be[8], b14 = be[12]
    const b21 = be[1], b22 = be[5], b23 = be[9], b24 = be[13]
    const b31 = be[2], b32 = be[6], b33 = be[10], b34 = be[14]
    const b41 = be[3], b42 = be[7], b43 = be[11], b44 = be[15]
    elements[0] = a11 * b11 + a12 * b21 + a13 * b31 + a14 * b41
    elements[4] = a11 * b12 + a12 * b22 + a13 * b32 + a14 * b42
    elements[8] = a11 * b13 + a12 * b23 + a13 * b33 + a14 * b43
    elements[12] = a11 * b14 + a12 * b24 + a13 * b34 + a14 * b44
    elements[1] = a21 * b11 + a22 * b21 + a23 * b31 + a24 * b41
    elements[5] = a21 * b12 + a22 * b22 + a23 * b32 + a24 * b42
    elements[9] = a21 * b13 + a22 * b23 + a23 * b33 + a24 * b43
    elements[13] = a21 * b14 + a22 * b24 + a23 * b34 + a24 * b44
    elements[2] = a31 * b11 + a32 * b21 + a33 * b31 + a34 * b41
    elements[6] = a31 * b12 + a32 * b22 + a33 * b32 + a34 * b42
    elements[10] = a31 * b13 + a32 * b23 + a33 * b33 + a34 * b43
    elements[14] = a31 * b14 + a32 * b24 + a33 * b34 + a34 * b44
    elements[3] = a41 * b11 + a42 * b21 + a43 * b31 + a44 * b41
    elements[7] = a41 * b12 + a42 * b22 + a43 * b32 + a44 * b42
    elements[11] = a41 * b13 + a42 * b23 + a43 * b33 + a44 * b43
    elements[15] = a41 * b14 + a42 * b24 + a43 * b34 + a44 * b44
    return this
  }

  invert(): this {
    const elements = this.elements
    const n11 = elements[0], n21 = elements[1], n31 = elements[2], n41 = elements[3]
    const n12 = elements[4], n22 = elements[5], n32 = elements[6], n42 = elements[7]
    const n13 = elements[8], n23 = elements[9], n33 = elements[10], n43 = elements[11]
    const n14 = elements[12], n24 = elements[13], n34 = elements[14], n44 = elements[15]
    const t11 = n23 * n34 * n42 - n24 * n33 * n42 + n24 * n32 * n43 - n22 * n34 * n43 - n23 * n32 * n44 + n22 * n33 * n44
    const t12 = n14 * n33 * n42 - n13 * n34 * n42 - n14 * n32 * n43 + n12 * n34 * n43 + n13 * n32 * n44 - n12 * n33 * n44
    const t13 = n13 * n24 * n42 - n14 * n23 * n42 + n14 * n22 * n43 - n12 * n24 * n43 - n13 * n22 * n44 + n12 * n23 * n44
    const t14 = n14 * n23 * n32 - n13 * n24 * n32 - n14 * n22 * n33 + n12 * n24 * n33 + n13 * n22 * n34 - n12 * n23 * n34
    const det = n11 * t11 + n21 * t12 + n31 * t13 + n41 * t14
    if (det === 0) return this.identity()
    const detInv = 1 / det
    elements[0] = t11 * detInv
    elements[1] = (n24 * n33 * n41 - n23 * n34 * n41 - n24 * n31 * n43 + n21 * n34 * n43 + n23 * n31 * n44 - n21 * n33 * n44) * detInv
    elements[2] = (n22 * n34 * n41 - n24 * n32 * n41 + n24 * n31 * n42 - n21 * n34 * n42 - n22 * n31 * n44 + n21 * n32 * n44) * detInv
    elements[3] = (n23 * n32 * n41 - n22 * n33 * n41 - n23 * n31 * n42 + n21 * n33 * n42 + n22 * n31 * n43 - n21 * n32 * n43) * detInv
    elements[4] = t12 * detInv
    elements[5] = (n13 * n34 * n41 - n14 * n33 * n41 + n14 * n31 * n43 - n11 * n34 * n43 - n13 * n31 * n44 + n11 * n33 * n44) * detInv
    elements[6] = (n14 * n32 * n41 - n12 * n34 * n41 - n14 * n31 * n42 + n11 * n34 * n42 + n12 * n31 * n44 - n11 * n32 * n44) * detInv
    elements[7] = (n12 * n33 * n41 - n13 * n32 * n41 + n13 * n31 * n42 - n11 * n33 * n42 - n12 * n31 * n43 + n11 * n32 * n43) * detInv
    elements[8] = t13 * detInv
    elements[9] = (n14 * n23 * n41 - n13 * n24 * n41 - n14 * n21 * n43 + n11 * n24 * n43 + n13 * n21 * n44 - n11 * n23 * n44) * detInv
    elements[10] = (n12 * n24 * n41 - n14 * n22 * n41 + n14 * n21 * n42 - n11 * n24 * n42 - n12 * n21 * n44 + n11 * n22 * n44) * detInv
    elements[11] = (n13 * n22 * n41 - n12 * n23 * n41 - n13 * n21 * n42 + n11 * n23 * n42 + n12 * n21 * n43 - n11 * n22 * n43) * detInv
    elements[12] = t14 * detInv
    elements[13] = (n13 * n24 * n31 - n14 * n23 * n31 + n14 * n21 * n33 - n11 * n24 * n33 - n13 * n21 * n34 + n11 * n23 * n34) * detInv
    elements[14] = (n14 * n22 * n31 - n12 * n24 * n31 - n14 * n21 * n32 + n11 * n24 * n32 + n12 * n21 * n34 - n11 * n22 * n34) * detInv
    elements[15] = (n12 * n23 * n31 - n13 * n22 * n31 + n13 * n21 * n32 - n11 * n23 * n32 - n12 * n21 * n33 + n11 * n22 * n33) * detInv
    return this
  }
}

/** Decompose a rotation matrix into Rx·Ry·Rz Euler angles (the group order). */
export function quatToEulerXYZ(q: Quat): { x: number; y: number; z: number } {
  const m = new Mat4().makeRotationFromQuaternion(q).elements
  const r00 = m[0]
  const r01 = m[4]
  const r02 = m[8]
  const r12 = m[9]
  const r22 = m[10]
  const y = Math.asin(Math.max(-1, Math.min(1, r02)))
  if (Math.abs(r02) < 0.9999999) {
    return {
      x: Math.atan2(-r12, r22),
      y,
      z: Math.atan2(-r01, r00),
    }
  }
  const r10 = m[1]
  const r11 = m[5]
  return {
    x: Math.atan2(r11, r10),
    y,
    z: 0,
  }
}
