/**
 * Self-contained procedural geometry kernel for the props module.
 *
 * Provides the small subset of the three.js geometry API that the original
 * prop builders use (BufferGeometry / BufferAttribute / Vector2 / Vector3 /
 * Matrix4 / Quaternion and primitive generators), implemented on plain typed
 * arrays so the ported builders keep their exact vertex layouts and UV
 * conventions without depending on three.js.
 *
 * Everything here is pure data: no scene graph, no renderer, no GPU objects.
 */

/** Typed-array backing store accepted by `BufferAttribute` (or a plain number array). */
export type AttributeArray = Float32Array | Uint16Array | Uint32Array | number[]

/** A named geometry attribute backed by a flat numeric array (three.js-like subset). */
export class BufferAttribute {
  array: AttributeArray
  itemSize: number
  count: number

  constructor(array: AttributeArray, itemSize: number) {
    this.array = array
    this.itemSize = itemSize
    this.count = array.length / itemSize
  }

  getX(index: number): number {
    return this.array[index * this.itemSize] as number
  }

  getY(index: number): number {
    return this.array[index * this.itemSize + 1] as number
  }

  getZ(index: number): number {
    return this.array[index * this.itemSize + 2] as number
  }

  setX(index: number, x: number): this {
    this.array[index * this.itemSize] = x
    return this
  }

  setY(index: number, y: number): this {
    this.array[index * this.itemSize + 1] = y
    return this
  }

  setZ(index: number, z: number): this {
    this.array[index * this.itemSize + 2] = z
    return this
  }

  setXY(index: number, x: number, y: number): this {
    const offset = index * this.itemSize
    this.array[offset] = x
    this.array[offset + 1] = y
    return this
  }

  setXYZ(index: number, x: number, y: number, z: number): this {
    const offset = index * this.itemSize
    this.array[offset] = x
    this.array[offset + 1] = y
    this.array[offset + 2] = z
    return this
  }

  getComponent(index: number, component: number): number {
    return this.array[index * this.itemSize + component] as number
  }

  setComponent(index: number, component: number, value: number): this {
    this.array[index * this.itemSize + component] = value
    return this
  }

  clone(): BufferAttribute {
    const copy = new Float32Array(this.array.length)
    copy.set(this.array as ArrayLike<number>)
    return new BufferAttribute(copy, this.itemSize)
  }
}

/** A contiguous slice of the index buffer mapped to a material slot. */
export interface GeometryGroup {
  start: number
  count: number
  materialIndex?: number
}

/** Indexed or non-indexed triangle mesh data with named attributes and optional material groups. */
export class BufferGeometry {
  attributes: Record<string, BufferAttribute> = {}
  index: BufferAttribute | null = null
  groups: GeometryGroup[] = []

  setAttribute(name: string, attribute: BufferAttribute): this {
    this.attributes[name] = attribute
    return this
  }

  getAttribute(name: string): BufferAttribute | undefined {
    return this.attributes[name]
  }

  deleteAttribute(name: string): this {
    delete this.attributes[name]
    return this
  }

  setIndex(index: BufferAttribute | number[] | null): this {
    if (index === null) {
      this.index = null
    } else if (Array.isArray(index)) {
      this.index = new BufferAttribute(index, 1)
    } else {
      this.index = index
    }
    return this
  }

  setDrawRange(_start: number, _count: number): this {
    return this
  }

  addGroup(start: number, count: number, materialIndex = 0): this {
    this.groups.push({ start, count, materialIndex })
    return this
  }

  clearGroups(): this {
    this.groups.length = 0
    return this
  }

  scale(x: number, y: number, z: number): this {
    const m = new Matrix4()
    m.elements[0] = x
    m.elements[5] = y
    m.elements[10] = z
    return this.applyMatrix4(m)
  }

  translate(x: number, y: number, z: number): this {
    const position = this.attributes.position
    if (position) {
      for (let i = 0; i < position.count; i++) {
        position.setXYZ(i, position.getX(i) + x, position.getY(i) + y, position.getZ(i) + z)
      }
    }
    return this
  }

  applyMatrix4(matrix: Matrix4): this {
    const position = this.attributes.position
    if (position) {
      const v = new Vector3()
      for (let i = 0; i < position.count; i++) {
        v.fromBufferAttribute(position, i).applyMatrix4(matrix)
        position.setXYZ(i, v.x, v.y, v.z)
      }
    }
    const normal = this.attributes.normal
    if (normal) {
      const normalMatrix = matrix.normalMatrix()
      const v = new Vector3()
      for (let i = 0; i < normal.count; i++) {
        v.fromBufferAttribute(normal, i).applyMatrix3(normalMatrix).normalize()
        normal.setXYZ(i, v.x, v.y, v.z)
      }
    }
    return this
  }

  computeVertexNormals(): this {
    const position = this.attributes.position
    if (!position) return this
    let normal = this.attributes.normal
    if (!normal) {
      normal = new BufferAttribute(new Float32Array(position.count * 3), 3)
      this.setAttribute('normal', normal)
    }
    const p = position.array as ArrayLike<number>
    const n = normal.array as Float32Array
    if (this.index) {
      const index = this.index.array as ArrayLike<number>
      for (let i = 0; i < n.length; i++) n[i] = 0
      for (let i = 0; i < index.length; i += 3) {
        const a = index[i] * 3
        const b = index[i + 1] * 3
        const c = index[i + 2] * 3
        const ax = p[a], ay = p[a + 1], az = p[a + 2]
        const bx = p[b], by = p[b + 1], bz = p[b + 2]
        const cx = p[c], cy = p[c + 1], cz = p[c + 2]
        const abx = bx - ax, aby = by - ay, abz = bz - az
        const acx = cx - ax, acy = cy - ay, acz = cz - az
        const nx = aby * acz - abz * acy
        const ny = abz * acx - abx * acz
        const nz = abx * acy - aby * acx
        n[a] += nx; n[a + 1] += ny; n[a + 2] += nz
        n[b] += nx; n[b + 1] += ny; n[b + 2] += nz
        n[c] += nx; n[c + 1] += ny; n[c + 2] += nz
      }
    } else {
      for (let i = 0; i < p.length; i += 9) {
        const ax = p[i], ay = p[i + 1], az = p[i + 2]
        const bx = p[i + 3], by = p[i + 4], bz = p[i + 5]
        const cx = p[i + 6], cy = p[i + 7], cz = p[i + 8]
        const abx = bx - ax, aby = by - ay, abz = bz - az
        const acx = cx - ax, acy = cy - ay, acz = cz - az
        const nx = aby * acz - abz * acy
        const ny = abz * acx - abx * acz
        const nz = abx * acy - aby * acx
        for (let k = 0; k < 3; k++) {
          n[i + k * 3] = nx
          n[i + k * 3 + 1] = ny
          n[i + k * 3 + 2] = nz
        }
      }
    }
    for (let i = 0; i < n.length; i += 3) {
      const len = Math.hypot(n[i], n[i + 1], n[i + 2]) || 1
      n[i] /= len
      n[i + 1] /= len
      n[i + 2] /= len
    }
    return this
  }

  clone(): BufferGeometry {
    const out = new BufferGeometry()
    for (const name of Object.keys(this.attributes)) {
      out.attributes[name] = this.attributes[name].clone()
    }
    if (this.index) out.index = this.index.clone()
    out.groups = this.groups.map((g) => ({ ...g }))
    return out
  }

  toNonIndexed(): BufferGeometry {
    if (!this.index) return this.clone()
    const out = new BufferGeometry()
    const index = this.index.array as ArrayLike<number>
    for (const name of Object.keys(this.attributes)) {
      const attr = this.attributes[name]
      const size = attr.itemSize
      const array = new Float32Array(index.length * size)
      for (let i = 0; i < index.length; i++) {
        const src = index[i] * size
        const dst = i * size
        for (let k = 0; k < size; k++) array[dst + k] = attr.array[src + k] as number
      }
      out.attributes[name] = new BufferAttribute(array, size)
    }
    return out
  }
}

// --- math --------------------------------------------------------------------

/** Two-component vector used by 2D curves, lathe profiles and triangulation. */
export class Vector2 {
  x: number
  y: number

  constructor(x = 0, y = 0) {
    this.x = x
    this.y = y
  }

  set(x: number, y: number): this {
    this.x = x
    this.y = y
    return this
  }

  clone(): Vector2 {
    return new Vector2(this.x, this.y)
  }

  copy(v: Vector2): this {
    this.x = v.x
    this.y = v.y
    return this
  }
}

/** Three-component vector with the vector math helpers the ported builders use. */
export class Vector3 {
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

  setX(x: number): this { this.x = x; return this }
  setY(y: number): this { this.y = y; return this }
  setZ(z: number): this { this.z = z; return this }

  setScalar(s: number): this {
    this.x = s; this.y = s; this.z = s
    return this
  }

  clone(): Vector3 {
    return new Vector3(this.x, this.y, this.z)
  }

  copy(v: Vector3): this {
    this.x = v.x; this.y = v.y; this.z = v.z
    return this
  }

  add(v: Vector3): this {
    this.x += v.x; this.y += v.y; this.z += v.z
    return this
  }

  addVectors(a: Vector3, b: Vector3): this {
    this.x = a.x + b.x; this.y = a.y + b.y; this.z = a.z + b.z
    return this
  }

  addScaledVector(v: Vector3, s: number): this {
    this.x += v.x * s; this.y += v.y * s; this.z += v.z * s
    return this
  }

  sub(v: Vector3): this {
    this.x -= v.x; this.y -= v.y; this.z -= v.z
    return this
  }

  subVectors(a: Vector3, b: Vector3): this {
    this.x = a.x - b.x; this.y = a.y - b.y; this.z = a.z - b.z
    return this
  }

  multiplyScalar(s: number): this {
    this.x *= s; this.y *= s; this.z *= s
    return this
  }

  divideScalar(s: number): this {
    return this.multiplyScalar(1 / s)
  }

  negate(): this {
    this.x = -this.x; this.y = -this.y; this.z = -this.z
    return this
  }

  dot(v: Vector3): number {
    return this.x * v.x + this.y * v.y + this.z * v.z
  }

  cross(v: Vector3): this {
    return this.crossVectors(this, v)
  }

  crossVectors(a: Vector3, b: Vector3): this {
    const ax = a.x, ay = a.y, az = a.z
    const bx = b.x, by = b.y, bz = b.z
    this.x = ay * bz - az * by
    this.y = az * bx - ax * bz
    this.z = ax * by - ay * bx
    return this
  }

  length(): number {
    return Math.hypot(this.x, this.y, this.z)
  }

  lengthSq(): number {
    return this.x * this.x + this.y * this.y + this.z * this.z
  }

  normalize(): this {
    const len = this.length() || 1
    return this.divideScalar(len)
  }

  distanceTo(v: Vector3): number {
    return Math.hypot(this.x - v.x, this.y - v.y, this.z - v.z)
  }

  distanceToSquared(v: Vector3): number {
    const dx = this.x - v.x, dy = this.y - v.y, dz = this.z - v.z
    return dx * dx + dy * dy + dz * dz
  }

  lerp(v: Vector3, t: number): this {
    this.x += (v.x - this.x) * t
    this.y += (v.y - this.y) * t
    this.z += (v.z - this.z) * t
    return this
  }

  fromBufferAttribute(attr: BufferAttribute, index: number): this {
    this.x = attr.getX(index)
    this.y = attr.getY(index)
    this.z = attr.getZ(index)
    return this
  }

  applyMatrix4(m: Matrix4): this {
    const x = this.x, y = this.y, z = this.z
    const e = m.elements
    const w = 1 / (e[3] * x + e[7] * y + e[11] * z + e[15])
    this.x = (e[0] * x + e[4] * y + e[8] * z + e[12]) * w
    this.y = (e[1] * x + e[5] * y + e[9] * z + e[13]) * w
    this.z = (e[2] * x + e[6] * y + e[10] * z + e[14]) * w
    return this
  }

  applyMatrix3(m: Matrix3): this {
    const x = this.x, y = this.y, z = this.z
    const e = m.elements
    this.x = e[0] * x + e[3] * y + e[6] * z
    this.y = e[1] * x + e[4] * y + e[7] * z
    this.z = e[2] * x + e[5] * y + e[8] * z
    return this
  }

  applyQuaternion(q: Quaternion): this {
    const x = this.x, y = this.y, z = this.z
    const qx = q.x, qy = q.y, qz = q.z, qw = q.w
    const ix = qw * x + qy * z - qz * y
    const iy = qw * y + qz * x - qx * z
    const iz = qw * z + qx * y - qy * x
    const iw = -qx * x - qy * y - qz * z
    this.x = ix * qw + iw * -qx + iy * -qz - iz * -qy
    this.y = iy * qw + iw * -qy + iz * -qx - ix * -qz
    this.z = iz * qw + iw * -qz + ix * -qy - iy * -qx
    return this
  }
}

/** 3x3 matrix (primarily the normal matrix and inverse of a 4x4 transform). */
export class Matrix3 {
  elements: number[] = [1, 0, 0, 0, 1, 0, 0, 0, 1]

  setFromMatrix4(m: Matrix4): this {
    const e = m.elements
    this.elements = [e[0], e[1], e[2], e[4], e[5], e[6], e[8], e[9], e[10]]
    return this
  }

  invert(): this {
    const e = this.elements
    const n11 = e[0], n21 = e[1], n31 = e[2]
    const n12 = e[3], n22 = e[4], n32 = e[5]
    const n13 = e[6], n23 = e[7], n33 = e[8]
    const t11 = n33 * n22 - n32 * n23
    const t12 = n32 * n13 - n33 * n12
    const t13 = n23 * n12 - n22 * n13
    const det = n11 * t11 + n21 * t12 + n31 * t13
    if (det === 0) return this
    const detInv = 1 / det
    e[0] = t11 * detInv
    e[1] = (n31 * n23 - n33 * n21) * detInv
    e[2] = (n32 * n21 - n31 * n22) * detInv
    e[3] = t12 * detInv
    e[4] = (n33 * n11 - n31 * n13) * detInv
    e[5] = (n31 * n12 - n32 * n11) * detInv
    e[6] = t13 * detInv
    e[7] = (n21 * n13 - n23 * n11) * detInv
    e[8] = (n22 * n11 - n21 * n12) * detInv
    return this
  }

  transpose(): this {
    const e = this.elements
    let t: number
    t = e[1]; e[1] = e[3]; e[3] = t
    t = e[2]; e[2] = e[6]; e[6] = t
    t = e[5]; e[5] = e[7]; e[7] = t
    return this
  }
}

/** 4x4 column-major matrix with compose/apply/invert operations (three.js layout). */
export class Matrix4 {
  elements: number[] = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]

  identity(): this {
    this.elements = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]
    return this
  }

  clone(): Matrix4 {
    const m = new Matrix4()
    m.elements = this.elements.slice()
    return m
  }

  copy(m: Matrix4): this {
    this.elements = m.elements.slice()
    return this
  }

  compose(position: Vector3, quaternion: Quaternion, scale: Vector3): this {
    const te = this.elements
    const x = quaternion.x, y = quaternion.y, z = quaternion.z, w = quaternion.w
    const x2 = x + x, y2 = y + y, z2 = z + z
    const xx = x * x2, xy = x * y2, xz = x * z2
    const yy = y * y2, yz = y * z2, zz = z * z2
    const wx = w * x2, wy = w * y2, wz = w * z2
    const sx = scale.x, sy = scale.y, sz = scale.z
    te[0] = (1 - (yy + zz)) * sx
    te[1] = (xy + wz) * sx
    te[2] = (xz - wy) * sx
    te[3] = 0
    te[4] = (xy - wz) * sy
    te[5] = (1 - (xx + zz)) * sy
    te[6] = (yz + wx) * sy
    te[7] = 0
    te[8] = (xz + wy) * sz
    te[9] = (yz - wx) * sz
    te[10] = (1 - (xx + yy)) * sz
    te[11] = 0
    te[12] = position.x
    te[13] = position.y
    te[14] = position.z
    te[15] = 1
    return this
  }

  multiply(m: Matrix4): this {
    return this.multiplyMatrices(this, m)
  }

  premultiply(m: Matrix4): this {
    return this.multiplyMatrices(m, this)
  }

  multiplyMatrices(a: Matrix4, b: Matrix4): this {
    const ae = a.elements, be = b.elements
    const out = new Array<number>(16)
    for (let row = 0; row < 4; row++) {
      for (let col = 0; col < 4; col++) {
        out[col * 4 + row] =
          ae[0 * 4 + row] * be[col * 4 + 0] +
          ae[1 * 4 + row] * be[col * 4 + 1] +
          ae[2 * 4 + row] * be[col * 4 + 2] +
          ae[3 * 4 + row] * be[col * 4 + 3]
      }
    }
    for (let i = 0; i < 16; i++) this.elements[i] = out[i]
    return this
  }

  makeRotationFromEuler(euler: Euler): this {
    const te = this.elements
    const x = euler.x, y = euler.y, z = euler.z
    const a = Math.cos(x), b = Math.sin(x)
    const c = Math.cos(y), d = Math.sin(y)
    const e = Math.cos(z), f = Math.sin(z)
    if (euler.order === 'XYZ') {
      const ae = a * e, af = a * f, be = b * e, bf = b * f
      te[0] = c * e
      te[4] = -c * f
      te[8] = d
      te[1] = af + be * d
      te[5] = ae - bf * d
      te[9] = -b * c
      te[2] = bf - ae * d
      te[6] = be + af * d
      te[10] = a * c
    } else if (euler.order === 'YXZ') {
      const ce = c * e, cf = c * f, de = d * e, df = d * f
      te[0] = ce + df * b
      te[4] = de * b - cf
      te[8] = a * d
      te[1] = a * f
      te[5] = a * e
      te[9] = -b
      te[2] = cf * b - de
      te[6] = df + ce * b
      te[10] = a * c
    } else if (euler.order === 'ZXY') {
      const ce = c * e, cf = c * f, de = d * e, df = d * f
      te[0] = ce - df * b
      te[4] = -a * f
      te[8] = de + cf * b
      te[1] = cf + de * b
      te[5] = a * e
      te[9] = df - ce * b
      te[2] = -a * d
      te[6] = b
      te[10] = a * c
    } else if (euler.order === 'ZYX') {
      const ae = a * e, af = a * f, be = b * e, bf = b * f
      te[0] = c * e
      te[4] = be * d - af
      te[8] = ae * d + bf
      te[1] = c * f
      te[5] = bf * d + ae
      te[9] = af * d - be
      te[2] = -d
      te[6] = b * c
      te[10] = a * c
    } else if (euler.order === 'YZX') {
      const ae = a * e, af = a * f, be = b * e, bf = b * f
      te[0] = c * e
      te[4] = bf - ae * d
      te[8] = be + af * d
      te[1] = c * f
      te[5] = ae + bf * d
      te[9] = af - be * d
      te[2] = -d
      te[6] = b * c
      te[10] = a * c
    } else if (euler.order === 'XZY') {
      const ce = c * e, cf = c * f, de = d * e, df = d * f
      te[0] = ce
      te[4] = -a * f
      te[8] = de * b + cf
      te[1] = de * f + cf * b
      te[5] = a * e
      te[9] = df - ce * b
      te[2] = -c * d
      te[6] = b
      te[10] = a * c
    }
    te[3] = 0
    te[7] = 0
    te[11] = 0
    te[12] = 0
    te[13] = 0
    te[14] = 0
    te[15] = 1
    return this
  }

  makeRotationAxis(axis: Vector3, angle: number): this {
    const c = Math.cos(angle)
    const s = Math.sin(angle)
    const t = 1 - c
    const x = axis.x, y = axis.y, z = axis.z
    const tx = t * x, ty = t * y
    const te = this.elements
    te[0] = tx * x + c
    te[1] = tx * y + s * z
    te[2] = tx * z - s * y
    te[3] = 0
    te[4] = tx * y - s * z
    te[5] = ty * y + c
    te[6] = ty * z + s * x
    te[7] = 0
    te[8] = tx * z + s * y
    te[9] = ty * z - s * x
    te[10] = t * z * z + c
    te[11] = 0
    te[12] = 0
    te[13] = 0
    te[14] = 0
    te[15] = 1
    return this
  }

  setPosition(x: number, y: number, z: number): this {
    const te = this.elements
    te[12] = x
    te[13] = y
    te[14] = z
    return this
  }

  normalMatrix(): Matrix3 {
    return new Matrix3().setFromMatrix4(this).invert().transpose()
  }
}

/** Extract translation and XYZ Euler rotation from a rigid transform matrix. */
export function decomposeMatrix(m: Matrix4): {
  x: number
  y: number
  z: number
  rx: number
  ry: number
  rz: number
} {
  const te = m.elements
  const x = te[12]
  const y = te[13]
  const z = te[14]
  const sx = Math.hypot(te[0], te[1], te[2]) || 1
  const sy = Math.hypot(te[4], te[5], te[6]) || 1
  const sz = Math.hypot(te[8], te[9], te[10]) || 1
  const m11 = te[0] / sx
  const m12 = te[4] / sy
  const m13 = te[8] / sz
  const m22 = te[5] / sy
  const m23 = te[9] / sz
  const m32 = te[6] / sy
  const m33 = te[10] / sz
  const ry = Math.asin(Math.max(-1, Math.min(1, m13)))
  let rx: number
  let rz: number
  if (Math.abs(m13) < 0.9999999) {
    rx = Math.atan2(-m23, m33)
    rz = Math.atan2(-m12, m11)
  } else {
    rx = Math.atan2(m32, m22)
    rz = 0
  }
  return { x, y, z, rx, ry, rz }
}

/** Unit quaternion for rotations (Euler conversion, axis-angle, setFromUnitVectors). */
export class Quaternion {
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

  identity(): this {
    this.x = 0; this.y = 0; this.z = 0; this.w = 1
    return this
  }

  clone(): Quaternion {
    return new Quaternion(this.x, this.y, this.z, this.w)
  }

  copy(q: Quaternion): this {
    this.x = q.x; this.y = q.y; this.z = q.z; this.w = q.w
    return this
  }

  set(x: number, y: number, z: number, w: number): this {
    this.x = x; this.y = y; this.z = z; this.w = w
    return this
  }

  setFromEuler(euler: Euler): this {
    const x = euler.x, y = euler.y, z = euler.z
    const c1 = Math.cos(x / 2), c2 = Math.cos(y / 2), c3 = Math.cos(z / 2)
    const s1 = Math.sin(x / 2), s2 = Math.sin(y / 2), s3 = Math.sin(z / 2)
    if (euler.order === 'XYZ') {
      this.x = s1 * c2 * c3 + c1 * s2 * s3
      this.y = c1 * s2 * c3 - s1 * c2 * s3
      this.z = c1 * c2 * s3 + s1 * s2 * c3
      this.w = c1 * c2 * c3 - s1 * s2 * s3
    } else if (euler.order === 'YXZ') {
      this.x = s1 * c2 * c3 + c1 * s2 * s3
      this.y = c1 * s2 * c3 - s1 * c2 * s3
      this.z = c1 * c2 * s3 - s1 * s2 * c3
      this.w = c1 * c2 * c3 + s1 * s2 * s3
    } else if (euler.order === 'ZXY') {
      this.x = s1 * c2 * c3 - c1 * s2 * s3
      this.y = c1 * s2 * c3 + s1 * c2 * s3
      this.z = c1 * c2 * s3 + s1 * s2 * c3
      this.w = c1 * c2 * c3 - s1 * s2 * s3
    } else if (euler.order === 'ZYX') {
      this.x = s1 * c2 * c3 - c1 * s2 * s3
      this.y = c1 * s2 * c3 + s1 * c2 * s3
      this.z = c1 * c2 * s3 - s1 * s2 * c3
      this.w = c1 * c2 * c3 + s1 * s2 * s3
    } else if (euler.order === 'YZX') {
      this.x = s1 * c2 * c3 + c1 * s2 * s3
      this.y = c1 * s2 * c3 + s1 * c2 * s3
      this.z = c1 * c2 * s3 - s1 * s2 * c3
      this.w = c1 * c2 * c3 - s1 * s2 * s3
    } else if (euler.order === 'XZY') {
      this.x = s1 * c2 * c3 - c1 * s2 * s3
      this.y = c1 * s2 * c3 - s1 * c2 * s3
      this.z = c1 * c2 * s3 + s1 * s2 * c3
      this.w = c1 * c2 * c3 + s1 * s2 * s3
    }
    return this
  }

  setFromAxisAngle(axis: Vector3, angle: number): this {
    const half = angle / 2
    const s = Math.sin(half)
    this.x = axis.x * s
    this.y = axis.y * s
    this.z = axis.z * s
    this.w = Math.cos(half)
    return this
  }

  setFromUnitVectors(vFrom: Vector3, vTo: Vector3): this {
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

  multiply(q: Quaternion): this {
    return this.multiplyQuaternions(this, q)
  }

  multiplyQuaternions(a: Quaternion, b: Quaternion): this {
    const qax = a.x, qay = a.y, qaz = a.z, qaw = a.w
    const qbx = b.x, qby = b.y, qbz = b.z, qbw = b.w
    this.x = qax * qbw + qaw * qbx + qay * qbz - qaz * qby
    this.y = qay * qbw + qaw * qby + qaz * qbx - qax * qbz
    this.z = qaz * qbw + qaw * qbz + qax * qby - qay * qbx
    this.w = qaw * qbw - qax * qbx - qay * qby - qaz * qbz
    return this
  }

  normalize(): this {
    const len = Math.hypot(this.x, this.y, this.z, this.w) || 1
    this.x /= len; this.y /= len; this.z /= len; this.w /= len
    return this
  }
}

/** XYZ Euler rotation angles in radians. */
export class Euler {
  x: number
  y: number
  z: number
  order: 'XYZ' | 'YXZ' | 'ZXY' | 'ZYX' | 'YZX' | 'XZY'

  constructor(x = 0, y = 0, z = 0, order: Euler['order'] = 'XYZ') {
    this.x = x
    this.y = y
    this.z = z
    this.order = order
  }

  set(x: number, y: number, z: number, order: Euler['order'] = this.order): this {
    this.x = x
    this.y = y
    this.z = z
    this.order = order
    return this
  }

  clone(): Euler {
    return new Euler(this.x, this.y, this.z, this.order)
  }
}

/** RGB colour helper working in linear space with sRGB conversion helpers. */
export class Color {
  r: number
  g: number
  b: number

  constructor(r: number | Color = 0, g?: number, b?: number) {
    if (r instanceof Color) {
      this.r = r.r; this.g = r.g; this.b = r.b
    } else if (g === undefined) {
      this.r = 0; this.g = 0; this.b = 0
      this.setHex(r)
    } else {
      this.r = r
      this.g = g as number
      this.b = b as number
    }
  }

  setHex(hex: number): this {
    this.r = ((hex >> 16) & 255) / 255
    this.g = ((hex >> 8) & 255) / 255
    this.b = (hex & 255) / 255
    return this
  }

  setRGB(r: number, g: number, b: number): this {
    this.r = r; this.g = g; this.b = b
    return this
  }

  copy(c: Color): this {
    this.r = c.r; this.g = c.g; this.b = c.b
    return this
  }

  clone(): Color {
    return new Color(this.r, this.g, this.b)
  }

  multiplyScalar(s: number): this {
    this.r *= s; this.g *= s; this.b *= s
    return this
  }

  lerp(c: Color, t: number): this {
    this.r += (c.r - this.r) * t
    this.g += (c.g - this.g) * t
    this.b += (c.b - this.b) * t
    return this
  }
}

/** Small math utilities (clamp, degree/radian conversion, Euclidean modulo) mirroring three.js `MathUtils`. */
export const MathUtils = {
  clamp(value: number, min: number, max: number): number {
    return Math.max(min, Math.min(max, value))
  },
  degToRad(degrees: number): number {
    return (degrees * Math.PI) / 180
  },
  radToDeg(radians: number): number {
    return (radians * 180) / Math.PI
  },
  lerp(x: number, y: number, t: number): number {
    return (1 - t) * x + t * y
  },
}

// --- primitive generators ----------------------------------------------------

/** Flat rectangle centered on the origin in the XY plane with standard 0..1 UVs. */
export class PlaneGeometry extends BufferGeometry {
  constructor(width = 1, height = 1, widthSegments = 1, heightSegments = 1) {
    super()
    const gridX = Math.floor(widthSegments)
    const gridY = Math.floor(heightSegments)
    const gridX1 = gridX + 1
    const gridY1 = gridY + 1
    const segmentWidth = width / gridX
    const segmentHeight = height / gridY
    const widthHalf = width / 2
    const heightHalf = height / 2
    const vertices: number[] = []
    const normals: number[] = []
    const uvs: number[] = []
    const indices: number[] = []
    for (let iy = 0; iy < gridY1; iy++) {
      const y = iy * segmentHeight - heightHalf
      for (let ix = 0; ix < gridX1; ix++) {
        const x = ix * segmentWidth - widthHalf
        vertices.push(x, -y, 0)
        normals.push(0, 0, 1)
        uvs.push(ix / gridX, 1 - iy / gridY)
      }
    }
    for (let iy = 0; iy < gridY; iy++) {
      for (let ix = 0; ix < gridX; ix++) {
        const a = ix + gridX1 * iy
        const b = ix + gridX1 * (iy + 1)
        const c = ix + 1 + gridX1 * (iy + 1)
        const d = ix + 1 + gridX1 * iy
        indices.push(a, b, d, b, c, d)
      }
    }
    this.setAttribute('position', new BufferAttribute(new Float32Array(vertices), 3))
    this.setAttribute('normal', new BufferAttribute(new Float32Array(normals), 3))
    this.setAttribute('uv', new BufferAttribute(new Float32Array(uvs), 2))
    this.setIndex(indices)
  }
}

/** Axis-aligned box with per-face normals and standard box UVs. */
export class BoxGeometry extends BufferGeometry {
  constructor(
    width = 1,
    height = 1,
    depth = 1,
    widthSegments = 1,
    heightSegments = 1,
    depthSegments = 1
  ) {
    super()
    const vertices: number[] = []
    const normals: number[] = []
    const uvs: number[] = []
    const indices: number[] = []
    let vertexCounter = 0
    const vector = new Vector3()

    const buildPlane = (
      u: 'x' | 'y' | 'z',
      v: 'x' | 'y' | 'z',
      w: 'x' | 'y' | 'z',
      udir: number,
      vdir: number,
      planeWidth: number,
      planeHeight: number,
      planeDepth: number,
      gridX: number,
      gridY: number
    ): void => {
      const segmentWidth = planeWidth / gridX
      const segmentHeight = planeHeight / gridY
      const widthHalf = planeWidth / 2
      const heightHalf = planeHeight / 2
      const depthHalf = planeDepth / 2
      const gridX1 = gridX + 1
      const gridY1 = gridY + 1
      let localCounter = 0
      for (let iy = 0; iy < gridY1; iy++) {
        const y = iy * segmentHeight - heightHalf
        for (let ix = 0; ix < gridX1; ix++) {
          const x = ix * segmentWidth - widthHalf
          vector[u] = x * udir
          vector[v] = y * vdir
          vector[w] = depthHalf
          vertices.push(vector.x, vector.y, vector.z)
          vector[u] = 0
          vector[v] = 0
          vector[w] = planeDepth > 0 ? 1 : -1
          normals.push(vector.x, vector.y, vector.z)
          uvs.push(ix / gridX, 1 - iy / gridY)
          localCounter += 1
        }
      }
      for (let iy = 0; iy < gridY; iy++) {
        for (let ix = 0; ix < gridX; ix++) {
          const a = ix + gridX1 * iy
          const b = ix + gridX1 * (iy + 1)
          const c = ix + 1 + gridX1 * (iy + 1)
          const d = ix + 1 + gridX1 * iy
          indices.push(a + vertexCounter, b + vertexCounter, d + vertexCounter)
          indices.push(b + vertexCounter, c + vertexCounter, d + vertexCounter)
        }
      }
      vertexCounter += localCounter
    }

    buildPlane('z', 'y', 'x', -1, -1, depth, height, width, depthSegments, heightSegments)
    buildPlane('z', 'y', 'x', 1, -1, depth, height, -width, depthSegments, heightSegments)
    buildPlane('x', 'z', 'y', 1, 1, width, depth, height, widthSegments, depthSegments)
    buildPlane('x', 'z', 'y', 1, -1, width, depth, -height, widthSegments, depthSegments)
    buildPlane('x', 'y', 'z', 1, -1, width, height, depth, widthSegments, heightSegments)
    buildPlane('x', 'y', 'z', -1, -1, width, height, -depth, widthSegments, heightSegments)

    this.setAttribute('position', new BufferAttribute(new Float32Array(vertices), 3))
    this.setAttribute('normal', new BufferAttribute(new Float32Array(normals), 3))
    this.setAttribute('uv', new BufferAttribute(new Float32Array(uvs), 2))
    this.setIndex(indices)
  }
}

/** Cylinder/frustum around the Y axis with optional caps and seam UVs. */
export class CylinderGeometry extends BufferGeometry {
  constructor(
    radiusTop = 1,
    radiusBottom = 1,
    height = 1,
    radialSegments = 32,
    heightSegments = 1,
    openEnded = false,
    thetaStart = 0,
    thetaLength = Math.PI * 2
  ) {
    super()
    const vertices: number[] = []
    const normals: number[] = []
    const uvs: number[] = []
    const indices: number[] = []
    const indexRows: number[][] = []
    const halfHeight = height / 2
    let index = 0

    const generateTorso = (): void => {
      const normal = new Vector3()
      const slope = (radiusBottom - radiusTop) / height
      for (let y = 0; y <= heightSegments; y++) {
        const row: number[] = []
        const v = y / heightSegments
        const radius = v * (radiusBottom - radiusTop) + radiusTop
        for (let x = 0; x <= radialSegments; x++) {
          const u = x / radialSegments
          const theta = u * thetaLength + thetaStart
          const sinTheta = Math.sin(theta)
          const cosTheta = Math.cos(theta)
          vertices.push(radius * sinTheta, -v * height + halfHeight, radius * cosTheta)
          normal.set(sinTheta, slope, cosTheta).normalize()
          normals.push(normal.x, normal.y, normal.z)
          uvs.push(u, 1 - v)
          row.push(index++)
        }
        indexRows.push(row)
      }
      for (let x = 0; x < radialSegments; x++) {
        for (let y = 0; y < heightSegments; y++) {
          const a = indexRows[y][x]
          const b = indexRows[y + 1][x]
          const c = indexRows[y + 1][x + 1]
          const d = indexRows[y][x + 1]
          if (radiusTop > 0 || y !== 0) indices.push(a, b, d)
          if (radiusBottom > 0 || y !== heightSegments - 1) indices.push(b, c, d)
        }
      }
    }

    const generateCap = (top: boolean): void => {
      const radius = top ? radiusTop : radiusBottom
      const sign = top ? 1 : -1
      // three.js pushes one centre vertex per segment first, then the ring,
      // and indexes the cap as (ring, ring + 1, centre). The previous version
      // pushed the ring first and indexed `centerIndex + x`, which ran past
      // the vertex count and produced long stray triangles once merged.
      const centerIndexStart = index
      for (let x = 1; x <= radialSegments; x++) {
        vertices.push(0, halfHeight * sign, 0)
        normals.push(0, sign, 0)
        uvs.push(0.5, 0.5)
        index++
      }
      const ringStart = index
      for (let x = 0; x <= radialSegments; x++) {
        const theta = (x / radialSegments) * thetaLength + thetaStart
        const sinTheta = Math.sin(theta)
        const cosTheta = Math.cos(theta)
        vertices.push(radius * sinTheta, halfHeight * sign, radius * cosTheta)
        normals.push(0, sign, 0)
        uvs.push(cosTheta * 0.5 + 0.5, sinTheta * 0.5 * sign + 0.5)
        index++
      }
      for (let x = 0; x < radialSegments; x++) {
        const center = centerIndexStart + x
        const ring = ringStart + x
        if (top) indices.push(ring, ring + 1, center)
        else indices.push(ring + 1, ring, center)
      }
    }

    generateTorso()
    if (!openEnded) {
      if (radiusTop > 0) generateCap(true)
      if (radiusBottom > 0) generateCap(false)
    }

    this.setAttribute('position', new BufferAttribute(new Float32Array(vertices), 3))
    this.setAttribute('normal', new BufferAttribute(new Float32Array(normals), 3))
    this.setAttribute('uv', new BufferAttribute(new Float32Array(uvs), 2))
    this.setIndex(indices)
  }
}

/** UV sphere centered on the origin with optional partial phi/theta ranges. */
export class SphereGeometry extends BufferGeometry {
  constructor(
    radius = 1,
    widthSegments = 32,
    heightSegments = 16,
    phiStart = 0,
    phiLength = Math.PI * 2,
    thetaStart = 0,
    thetaLength = Math.PI
  ) {
    super()
    const vertices: number[] = []
    const normals: number[] = []
    const uvs: number[] = []
    const indices: number[] = []
    const thetaEnd = Math.min(thetaStart + thetaLength, Math.PI)
    const vertex = new Vector3()
    const normal = new Vector3()
    for (let iy = 0; iy <= heightSegments; iy++) {
      const v = iy / heightSegments
      let uOffset = 0
      if (iy === 0 && thetaStart === 0) uOffset = 0.5 / widthSegments
      else if (iy === heightSegments && thetaEnd === Math.PI) uOffset = -0.5 / widthSegments
      for (let ix = 0; ix <= widthSegments; ix++) {
        const u = ix / widthSegments
        vertex.x = -radius * Math.cos(phiStart + u * phiLength) * Math.sin(thetaStart + v * thetaLength)
        vertex.y = radius * Math.cos(thetaStart + v * thetaLength)
        vertex.z = radius * Math.sin(phiStart + u * phiLength) * Math.sin(thetaStart + v * thetaLength)
        vertices.push(vertex.x, vertex.y, vertex.z)
        normal.copy(vertex).normalize()
        normals.push(normal.x, normal.y, normal.z)
        uvs.push(u + uOffset, 1 - v)
      }
    }
    for (let iy = 0; iy < heightSegments; iy++) {
      for (let ix = 0; ix < widthSegments; ix++) {
        const a = (widthSegments + 1) * iy + ix
        const b = (widthSegments + 1) * (iy + 1) + ix
        const c = (widthSegments + 1) * (iy + 1) + ix + 1
        const d = (widthSegments + 1) * iy + ix + 1
        if (iy !== 0 || thetaStart > 0) indices.push(a, b, d)
        if (iy !== heightSegments - 1 || thetaEnd < Math.PI) indices.push(b, c, d)
      }
    }
    this.setAttribute('position', new BufferAttribute(new Float32Array(vertices), 3))
    this.setAttribute('normal', new BufferAttribute(new Float32Array(normals), 3))
    this.setAttribute('uv', new BufferAttribute(new Float32Array(uvs), 2))
    this.setIndex(indices)
  }
}

/** Surface of revolution around Y from a 2D `[radius, y]` profile. */
export class LatheGeometry extends BufferGeometry {
  constructor(points: Vector2[], segments = 12, phiStart = 0, phiLength = Math.PI * 2) {
    super()
    const vertices: number[] = []
    const uvs: number[] = []
    const indices: number[] = []
    const profileNormals: number[] = []
    const inverseSegments = 1 / segments
    const vertex = new Vector3()
    const normal = new Vector3()
    const curNormal = new Vector3()
    const prevNormal = new Vector3()
    let dx = 0
    let dy = 0

    for (let j = 0; j <= points.length - 1; j++) {
      switch (j) {
        case 0:
          dx = points[j + 1].x - points[j].x
          dy = points[j + 1].y - points[j].y
          normal.x = dy
          normal.y = -dx
          normal.z = dy * 0
          prevNormal.copy(normal)
          normal.normalize()
          profileNormals.push(normal.x, normal.y, normal.z)
          break
        case points.length - 1:
          profileNormals.push(prevNormal.x, prevNormal.y, prevNormal.z)
          break
        default:
          dx = points[j + 1].x - points[j].x
          dy = points[j + 1].y - points[j].y
          normal.x = dy
          normal.y = -dx
          normal.z = dy * 0
          curNormal.copy(normal)
          normal.x += prevNormal.x
          normal.y += prevNormal.y
          normal.z += prevNormal.z
          normal.normalize()
          profileNormals.push(normal.x, normal.y, normal.z)
          prevNormal.copy(curNormal)
          break
      }
    }

    const normals: number[] = []
    for (let i = 0; i <= segments; i++) {
      const phi = phiStart + i * inverseSegments * phiLength
      const sin = Math.sin(phi)
      const cos = Math.cos(phi)
      for (let j = 0; j <= points.length - 1; j++) {
        vertex.x = points[j].x * sin
        vertex.y = points[j].y
        vertex.z = points[j].x * cos
        vertices.push(vertex.x, vertex.y, vertex.z)
        normal.x = profileNormals[j * 3 + 0]
        normal.y = profileNormals[j * 3 + 1]
        normal.z = profileNormals[j * 3 + 2]
        normal.x = normal.x * sin
        normal.y = normal.y
        normal.z = normal.z * cos
        normals.push(normal.x, normal.y, normal.z)
        uvs.push(i / segments, j / (points.length - 1))
      }
    }

    for (let i = 0; i < segments; i++) {
      for (let j = 0; j < points.length - 1; j++) {
        const base = j + i * points.length
        const a = base
        const b = base + points.length
        const c = base + points.length + 1
        const d = base + 1
        indices.push(a, b, d)
        indices.push(c, d, b)
      }
    }

    this.setAttribute('position', new BufferAttribute(new Float32Array(vertices), 3))
    this.setAttribute('normal', new BufferAttribute(new Float32Array(normals), 3))
    this.setAttribute('uv', new BufferAttribute(new Float32Array(uvs), 2))
    this.setIndex(indices)
  }
}

/** Torus in the XZ plane around Y with a configurable arc. */
export class TorusGeometry extends BufferGeometry {
  constructor(
    radius = 1,
    tube = 0.4,
    radialSegments = 12,
    tubularSegments = 48,
    arc = Math.PI * 2
  ) {
    super()
    const vertices: number[] = []
    const normals: number[] = []
    const uvs: number[] = []
    const indices: number[] = []
    const vertex = new Vector3()
    const normal = new Vector3()
    const center = new Vector3()
    for (let j = 0; j <= radialSegments; j++) {
      for (let i = 0; i <= tubularSegments; i++) {
        const u = (i / tubularSegments) * arc
        const v = (j / radialSegments) * Math.PI * 2
        vertex.x = (radius + tube * Math.cos(v)) * Math.cos(u)
        vertex.y = (radius + tube * Math.cos(v)) * Math.sin(u)
        vertex.z = tube * Math.sin(v)
        vertices.push(vertex.x, vertex.y, vertex.z)
        center.x = radius * Math.cos(u)
        center.y = radius * Math.sin(u)
        normal.subVectors(vertex, center).normalize()
        normals.push(normal.x, normal.y, normal.z)
        uvs.push(i / tubularSegments, j / radialSegments)
      }
    }
    for (let j = 1; j <= radialSegments; j++) {
      for (let i = 1; i <= tubularSegments; i++) {
        const a = (tubularSegments + 1) * j + i - 1
        const b = (tubularSegments + 1) * (j - 1) + i - 1
        const c = (tubularSegments + 1) * (j - 1) + i
        const d = (tubularSegments + 1) * j + i
        indices.push(a, b, d)
        indices.push(b, c, d)
      }
    }
    this.setAttribute('position', new BufferAttribute(new Float32Array(vertices), 3))
    this.setAttribute('normal', new BufferAttribute(new Float32Array(normals), 3))
    this.setAttribute('uv', new BufferAttribute(new Float32Array(uvs), 2))
    this.setIndex(indices)
  }
}

// --- curves ------------------------------------------------------------------

/** Cubic Hermite spline coefficients for one axis of a Catmull-Rom curve. */
class CubicPoly {
  c0 = 0
  c1 = 0
  c2 = 0
  c3 = 0

  init(x0: number, x1: number, t0: number, t1: number): void {
    this.c0 = x0
    this.c1 = t0
    this.c2 = -3 * x0 + 3 * x1 - 2 * t0 - t1
    this.c3 = 2 * x0 - 2 * x1 + t0 + t1
  }

  initNonuniformCatmullRom(
    x0: number,
    x1: number,
    x2: number,
    x3: number,
    dt0: number,
    dt1: number,
    dt2: number
  ): void {
    let t1 = (x1 - x0) / dt0 - (x2 - x0) / (dt0 + dt1) + (x2 - x1) / dt1
    let t2 = (x2 - x1) / dt1 - (x3 - x1) / (dt1 + dt2) + (x3 - x2) / dt2
    t1 *= dt1
    t2 *= dt1
    this.init(x1, x2, t1, t2)
  }

  initCatmullRom(x0: number, x1: number, x2: number, x3: number, tension: number): void {
    this.init(x1, x2, tension * (x2 - x0), tension * (x3 - x1))
  }

  calc(t: number): number {
    const t2 = t * t
    const t3 = t2 * t
    return this.c0 + this.c1 * t + this.c2 * t2 + this.c3 * t3
  }
}

/** Catmull-Rom spline through 3D points with tension control and arc-length sampling. */
export class CatmullRomCurve3 {
  points: Vector3[]
  closed: boolean
  curveType: 'centripetal' | 'chordal' | 'catmullrom'
  tension: number
  private cacheArcLengths: number[] | null = null
  private needsUpdate = true

  constructor(
    points: Vector3[] = [],
    closed = false,
    curveType: 'centripetal' | 'chordal' | 'catmullrom' = 'centripetal',
    tension = 0.5
  ) {
    this.points = points
    this.closed = closed
    this.curveType = curveType
    this.tension = tension
  }

  getPoint(t: number, optionalTarget = new Vector3()): Vector3 {
    const point = optionalTarget
    const points = this.points
    const l = points.length
    const p = (l - (this.closed ? 0 : 1)) * t
    let intPoint = Math.floor(p)
    let weight = p - intPoint
    if (this.closed) {
      intPoint += intPoint > 0 ? 0 : (Math.floor(Math.abs(intPoint) / l) + 1) * l
    } else if (weight === 0 && intPoint === l - 1) {
      intPoint = l - 2
      weight = 1
    }
    let p0: Vector3
    let p3: Vector3
    if (this.closed || intPoint > 0) {
      p0 = points[(intPoint - 1) % l]
    } else {
      p0 = new Vector3().subVectors(points[0], points[1]).add(points[0])
    }
    const p1 = points[intPoint % l]
    const p2 = points[(intPoint + 1) % l]
    if (this.closed || intPoint + 2 < l) {
      p3 = points[(intPoint + 2) % l]
    } else {
      p3 = new Vector3().subVectors(points[l - 1], points[l - 2]).add(points[l - 1])
    }
    const px = new CubicPoly()
    const py = new CubicPoly()
    const pz = new CubicPoly()
    if (this.curveType === 'centripetal' || this.curveType === 'chordal') {
      const pow = this.curveType === 'chordal' ? 0.5 : 0.25
      let dt0 = Math.pow(p0.distanceToSquared(p1), pow)
      let dt1 = Math.pow(p1.distanceToSquared(p2), pow)
      let dt2 = Math.pow(p2.distanceToSquared(p3), pow)
      if (dt1 < 1e-4) dt1 = 1.0
      if (dt0 < 1e-4) dt0 = dt1
      if (dt2 < 1e-4) dt2 = dt1
      px.initNonuniformCatmullRom(p0.x, p1.x, p2.x, p3.x, dt0, dt1, dt2)
      py.initNonuniformCatmullRom(p0.y, p1.y, p2.y, p3.y, dt0, dt1, dt2)
      pz.initNonuniformCatmullRom(p0.z, p1.z, p2.z, p3.z, dt0, dt1, dt2)
    } else {
      px.initCatmullRom(p0.x, p1.x, p2.x, p3.x, this.tension)
      py.initCatmullRom(p0.y, p1.y, p2.y, p3.y, this.tension)
      pz.initCatmullRom(p0.z, p1.z, p2.z, p3.z, this.tension)
    }
    point.set(px.calc(weight), py.calc(weight), pz.calc(weight))
    return point
  }

  getPointAt(u: number, optionalTarget = new Vector3()): Vector3 {
    const t = this.getUtoTmapping(u)
    return this.getPoint(t, optionalTarget)
  }

  getTangent(t: number, optionalTarget = new Vector3()): Vector3 {
    const delta = 0.0001
    let t1 = t - delta
    let t2 = t + delta
    if (t1 < 0) t1 = 0
    if (t2 > 1) t2 = 1
    const pt1 = this.getPoint(t1)
    const pt2 = this.getPoint(t2)
    return optionalTarget.subVectors(pt2, pt1).normalize()
  }

  getTangentAt(u: number, optionalTarget = new Vector3()): Vector3 {
    const t = this.getUtoTmapping(u)
    return this.getTangent(t, optionalTarget)
  }

  getLengths(divisions = 200): number[] {
    if (this.cacheArcLengths && this.cacheArcLengths.length === divisions + 1 && !this.needsUpdate) {
      return this.cacheArcLengths
    }
    this.needsUpdate = false
    const cache: number[] = []
    let last = this.getPoint(0)
    let sum = 0
    cache.push(0)
    for (let p = 1; p <= divisions; p++) {
      const current = this.getPoint(p / divisions)
      sum += current.distanceTo(last)
      cache.push(sum)
      last = current
    }
    this.cacheArcLengths = cache
    return cache
  }

  getLength(): number {
    const lengths = this.getLengths()
    return lengths[lengths.length - 1]
  }

  getUtoTmapping(u: number): number {
    const arcLengths = this.getLengths()
    const il = arcLengths.length
    const targetArcLength = u * arcLengths[il - 1]
    let low = 0
    let high = il - 1
    while (low <= high) {
      const i = Math.floor(low + (high - low) / 2)
      const comparison = arcLengths[i] - targetArcLength
      if (comparison < 0) low = i + 1
      else if (comparison > 0) high = i - 1
      else {
        high = i
        break
      }
    }
    let i = high
    if (arcLengths[i] === targetArcLength) return i / (il - 1)
    const lengthBefore = arcLengths[i]
    const lengthAfter = arcLengths[i + 1]
    const segmentLength = lengthAfter - lengthBefore
    const segmentFraction = (targetArcLength - lengthBefore) / segmentLength
    return (i + segmentFraction) / (il - 1)
  }

  computeFrenetFrames(
    segments: number,
    closed: boolean
  ): { tangents: Vector3[]; normals: Vector3[]; binormals: Vector3[] } {
    const tangents: Vector3[] = []
    const normals: Vector3[] = []
    const binormals: Vector3[] = []
    const vec = new Vector3()
    const mat = new Matrix4()
    for (let i = 0; i <= segments; i++) {
      const u = i / segments
      tangents[i] = this.getTangentAt(u, new Vector3())
    }
    normals[0] = new Vector3()
    binormals[0] = new Vector3()
    let min = Number.MAX_VALUE
    const tx = Math.abs(tangents[0].x)
    const ty = Math.abs(tangents[0].y)
    const tz = Math.abs(tangents[0].z)
    const normal = new Vector3()
    if (tx <= min) {
      min = tx
      normal.set(1, 0, 0)
    }
    if (ty <= min) {
      min = ty
      normal.set(0, 1, 0)
    }
    if (tz <= min) {
      normal.set(0, 0, 1)
    }
    vec.crossVectors(tangents[0], normal).normalize()
    normals[0].crossVectors(tangents[0], vec)
    binormals[0].crossVectors(tangents[0], normals[0])
    for (let i = 1; i <= segments; i++) {
      normals[i] = normals[i - 1].clone()
      binormals[i] = binormals[i - 1].clone()
      vec.crossVectors(tangents[i - 1], tangents[i])
      if (vec.length() > Number.EPSILON) {
        vec.normalize()
        const theta = Math.acos(MathUtils.clamp(tangents[i - 1].dot(tangents[i]), -1, 1))
        normals[i].applyMatrix4(mat.makeRotationAxis(vec, theta))
      }
      binormals[i].crossVectors(tangents[i], normals[i])
    }
    if (closed) {
      const theta = Math.acos(MathUtils.clamp(normals[0].dot(normals[segments]), -1, 1))
      const sign = normals[0].cross(normals[segments]).dot(tangents[segments]) > 0 ? 1 : -1
      const angle = theta / sign
      for (let i = 1; i <= segments; i++) {
        normals[i].applyMatrix4(mat.makeRotationAxis(tangents[i], angle * i))
        binormals[i].crossVectors(tangents[i], normals[i])
      }
    }
    return { tangents, normals, binormals }
  }
}

/** Swept circular tube along a `CatmullRomCurve3` using Frenet frames. */
export class TubeGeometry extends BufferGeometry {
  constructor(
    path: CatmullRomCurve3,
    tubularSegments = 64,
    radius = 1,
    radialSegments = 8,
    closed = false
  ) {
    super()
    const vertices: number[] = []
    const normals: number[] = []
    const uvs: number[] = []
    const indices: number[] = []
    const frames = path.computeFrenetFrames(tubularSegments, closed)
    const P = new Vector3()
    const N = new Vector3()
    const B = new Vector3()
    const normal = new Vector3()
    for (let i = 0; i < tubularSegments + 1; i++) {
      path.getPointAt(i / tubularSegments, P)
      N.copy(frames.normals[i])
      B.copy(frames.binormals[i])
      for (let j = 0; j <= radialSegments; j++) {
        const v = (j / radialSegments) * Math.PI * 2
        const sin = Math.sin(v)
        const cos = -Math.cos(v)
        normal.x = cos * N.x + sin * B.x
        normal.y = cos * N.y + sin * B.y
        normal.z = cos * N.z + sin * B.z
        normal.normalize()
        normals.push(normal.x, normal.y, normal.z)
        vertices.push(P.x + radius * normal.x, P.y + radius * normal.y, P.z + radius * normal.z)
      }
    }
    for (let j = 1; j <= tubularSegments; j++) {
      for (let i = 1; i <= radialSegments; i++) {
        const a = (radialSegments + 1) * (j - 1) + (i - 1)
        const b = (radialSegments + 1) * j + (i - 1)
        const c = (radialSegments + 1) * j + i
        const d = (radialSegments + 1) * (j - 1) + i
        indices.push(a, b, d)
        indices.push(b, c, d)
      }
    }
    for (let i = 0; i < tubularSegments + 1; i++) {
      for (let j = 0; j <= radialSegments; j++) {
        uvs.push(i / tubularSegments, j / radialSegments)
      }
    }
    this.setAttribute('position', new BufferAttribute(new Float32Array(vertices), 3))
    this.setAttribute('normal', new BufferAttribute(new Float32Array(normals), 3))
    this.setAttribute('uv', new BufferAttribute(new Float32Array(uvs), 2))
    this.setIndex(indices)
  }
}

// --- polygon triangulation ---------------------------------------------------

/** Polygon triangulation helpers (ear clipping), matching three.js `ShapeUtils`. */
export const ShapeUtils = {
  /** Ear-clipping triangulation for a simple polygon (no holes). */
  triangulateShape(contour: Vector2[], holes: Vector2[][] = []): number[][] {
    const points: Vector2[] = contour.slice()
    for (const hole of holes) points.push(...hole)
    const n = points.length
    if (n < 3) return []
    const indices: number[] = []
    for (let i = 0; i < n; i++) indices.push(i)
    let area = 0
    for (let i = 0; i < n; i++) {
      const a = points[i]
      const b = points[(i + 1) % n]
      area += a.x * b.y - b.x * a.y
    }
    if (area < 0) indices.reverse()
    const triangles: number[][] = []
    const cross = (a: Vector2, b: Vector2, c: Vector2): number =>
      (b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x)
    const pointInTriangle = (p: Vector2, a: Vector2, b: Vector2, c: Vector2): boolean => {
      const d1 = cross(a, b, p)
      const d2 = cross(b, c, p)
      const d3 = cross(c, a, p)
      const hasNeg = d1 < 0 || d2 < 0 || d3 < 0
      const hasPos = d1 > 0 || d2 > 0 || d3 > 0
      return !(hasNeg && hasPos)
    }
    let guard = 0
    while (indices.length > 3 && guard++ < n * n) {
      let clipped = false
      for (let i = 0; i < indices.length; i++) {
        const i0 = indices[(i + indices.length - 1) % indices.length]
        const i1 = indices[i]
        const i2 = indices[(i + 1) % indices.length]
        const a = points[i0]
        const b = points[i1]
        const c = points[i2]
        if (cross(a, b, c) <= 0) continue
        let contains = false
        for (let j = 0; j < indices.length; j++) {
          const k = indices[j]
          if (k === i0 || k === i1 || k === i2) continue
          if (pointInTriangle(points[k], a, b, c)) {
            contains = true
            break
          }
        }
        if (contains) continue
        triangles.push([i0, i1, i2])
        indices.splice(i, 1)
        clipped = true
        break
      }
      if (!clipped) break
    }
    if (indices.length === 3) triangles.push([indices[0], indices[1], indices[2]])
    return triangles
  },
}

// --- core geometry helpers (the original's src/core/geometry.js) -------------

/** The original's `p3`: a 24-vertex chamfered box with corner normals. */
export function p3(
  width: number,
  height: number,
  depth: number,
  bevel = 0.01,
  anchor: 'center' | 'bottom' = 'center'
): BufferGeometry {
  bevel = Math.max(5e-4, Math.min(bevel, width / 2 - 1e-4, height / 2 - 1e-4, depth / 2 - 1e-4))
  const hw = width / 2
  const hh = height / 2
  const hd = depth / 2
  const positions = new Float32Array(72)
  const normals = new Float32Array(72)
  const uvs = new Float32Array(48)
  const indexOf = (x: number, y: number, z: number, face: number): number =>
    ((x > 0 ? 1 : 0) + (y > 0 ? 2 : 0) + (z > 0 ? 4 : 0)) * 3 + face
  for (const x of [-1, 1]) {
    for (const y of [-1, 1]) {
      for (const z of [-1, 1]) {
        const corners = [
          [x * hw, y * (hh - bevel), z * (hd - bevel)],
          [x * (hw - bevel), y * hh, z * (hd - bevel)],
          [x * (hw - bevel), y * (hh - bevel), z * hd],
        ]
        const axes = [
          [x, 0, 0],
          [0, y, 0],
          [0, 0, z],
        ]
        for (let face = 0; face < 3; face++) {
          const base = indexOf(x, y, z, face)
          positions.set(corners[face], base * 3)
          normals.set(axes[face], base * 3)
          if (face === 0) {
            uvs[base * 2] = corners[face][2]
            uvs[base * 2 + 1] = corners[face][1]
          } else if (face === 1) {
            uvs[base * 2] = corners[face][0]
            uvs[base * 2 + 1] = corners[face][2]
          } else {
            uvs[base * 2] = corners[face][0]
            uvs[base * 2 + 1] = corners[face][1]
          }
        }
      }
    }
  }
  const indices: number[] = []
  const pushTri = (a: number, b: number, c: number): void => {
    const ax = positions[a * 3], ay = positions[a * 3 + 1], az = positions[a * 3 + 2]
    const bx = positions[b * 3] - ax, by = positions[b * 3 + 1] - ay, bz = positions[b * 3 + 2] - az
    const cx = positions[c * 3] - ax, cy = positions[c * 3 + 1] - ay, cz = positions[c * 3 + 2] - az
    const nx = by * cz - bz * cy
    const ny = bz * cx - bx * cz
    const nz = bx * cy - by * cx
    const tx = ax + (bx + cx) / 3
    const ty = ay + (by + cy) / 3
    const tz = az + (bz + cz) / 3
    if (nx * tx + ny * ty + nz * tz >= 0) indices.push(a, b, c)
    else indices.push(a, c, b)
  }
  const quad = (a: number, b: number, c: number, d: number): void => {
    pushTri(a, b, c)
    pushTri(a, c, d)
  }
  const corners2d: Array<[number, number]> = [
    [-1, -1],
    [1, -1],
    [1, 1],
    [-1, 1],
  ]
  for (const x of [-1, 1]) {
    quad(...corners2d.map(([y, z]) => indexOf(x, y, z, 0)) as [number, number, number, number])
    quad(...corners2d.map(([y, z]) => indexOf(y, x, z, 1)) as [number, number, number, number])
    quad(...corners2d.map(([y, z]) => indexOf(y, z, x, 2)) as [number, number, number, number])
  }
  for (const x of [-1, 1]) {
    for (const y of [-1, 1]) {
      quad(indexOf(-1, x, y, 1), indexOf(1, x, y, 1), indexOf(1, x, y, 2), indexOf(-1, x, y, 2))
      quad(indexOf(x, -1, y, 0), indexOf(x, 1, y, 0), indexOf(x, 1, y, 2), indexOf(x, -1, y, 2))
      quad(indexOf(x, y, -1, 0), indexOf(x, y, 1, 0), indexOf(x, y, 1, 1), indexOf(x, y, -1, 1))
    }
  }
  for (const x of [-1, 1]) {
    for (const y of [-1, 1]) {
      for (const z of [-1, 1]) {
        pushTri(indexOf(x, y, z, 0), indexOf(x, y, z, 1), indexOf(x, y, z, 2))
      }
    }
  }
  const geo = new BufferGeometry()
  geo.setAttribute('position', new BufferAttribute(positions, 3))
  geo.setAttribute('normal', new BufferAttribute(normals, 3))
  geo.setAttribute('uv', new BufferAttribute(uvs, 2))
  geo.setIndex(indices)
  if (anchor === 'bottom') geo.translate(0, height / 2, 0)
  return geo
}

/** Box using world-scaled UVs on each face, optionally anchored at its bottom centre. */
export function boxGeometry(
  width: number,
  height: number,
  depth: number,
  anchor: 'center' | 'bottom' = 'center'
): BufferGeometry {
  const geo = new BoxGeometry(width, height, depth)
  const uv = geo.attributes.uv
  const position = geo.attributes.position
  const normal = geo.attributes.normal
  for (let i = 0; i < uv.count; i++) {
    const ax = Math.abs(normal.getX(i))
    const ay = Math.abs(normal.getY(i))
    const x = position.getX(i)
    const y = position.getY(i)
    const z = position.getZ(i)
    if (ax > 0.5) uv.setXY(i, z, y)
    else if (ay > 0.5) uv.setXY(i, x, z)
    else uv.setXY(i, x, y)
  }
  if (anchor === 'bottom') geo.translate(0, height / 2, 0)
  return geo
}

/** Cylinder with world-scaled UVs and optional bottom-centre anchoring. */
export function cylinderGeometry(
  radiusTop: number,
  radiusBottom: number,
  height: number,
  segments = 16,
  open = false,
  anchor: 'center' | 'bottom' = 'center'
): BufferGeometry {
  const geo = new CylinderGeometry(radiusTop, radiusBottom, height, segments, 1, open)
  const uv = geo.attributes.uv
  const position = geo.attributes.position
  const normal = geo.attributes.normal
  const circumference = Math.PI * (radiusTop + radiusBottom)
  for (let i = 0; i < uv.count; i++) {
    if (Math.abs(normal.getY(i)) > 0.9) uv.setXY(i, position.getX(i), position.getZ(i))
    else uv.setXY(i, uv.getX(i) * circumference, position.getY(i))
  }
  if (anchor === 'bottom') geo.translate(0, height / 2, 0)
  return geo
}

/** Tube mesh built from points via a Catmull-Rom spline, with world-scaled UVs. */
export function tubeGeometry(
  points: Array<Vector3 | [number, number, number]>,
  radius = 0.03,
  radialSegments = 8,
  closed = false,
  tension = 0
): BufferGeometry {
  const pts = points.map((p) =>
    p instanceof Vector3 ? p : new Vector3(p[0], p[1], p[2])
  )
  const curve = new CatmullRomCurve3(pts, closed, 'catmullrom', tension)
  const length = curve.getLength()
  const tubularSegments = Math.max(2, Math.ceil(length / Math.max(0.08, radius * 3)))
  const geo = new TubeGeometry(curve, Math.min(tubularSegments, 400), radius, radialSegments, closed)
  const uv = geo.attributes.uv
  for (let i = 0; i < uv.count; i++) {
    uv.setXY(i, uv.getX(i) * length, uv.getY(i) * Math.PI * 2 * radius)
  }
  return geo
}

/** Apply a position/rotation/scale transform to a geometry in place. */
export function transformGeometry(
  geo: BufferGeometry,
  { p = [0, 0, 0], r = [0, 0, 0], s = 1 }: { p?: number[]; r?: number[]; s?: number | number[] } = {}
): BufferGeometry {
  const euler = new Euler(r[0], r[1], r[2])
  const quat = new Quaternion().setFromEuler(euler)
  const pos = new Vector3(p[0], p[1], p[2])
  const scale = typeof s === 'number' ? new Vector3(s, s, s) : new Vector3(s[0], s[1], s[2])
  const matrix = new Matrix4().compose(pos, quat, scale)
  geo.applyMatrix4(matrix)
  return geo
}

/** Write a per-vertex colour attribute from a constant or a position callback. */
export function colorGeometry(
  geo: BufferGeometry,
  color: number[] | ((x: number, y: number, z: number) => number[])
): BufferGeometry {
  const position = geo.attributes.position
  const count = position.count
  const colors = new Float32Array(count * 3)
  for (let i = 0; i < count; i++) {
    const c =
      typeof color === 'function'
        ? color(position.getX(i), position.getY(i), position.getZ(i))
        : color
    colors[i * 3] = c[0]
    colors[i * 3 + 1] = c[1]
    colors[i * 3 + 2] = c[2]
  }
  geo.setAttribute('color', new BufferAttribute(colors, 3))
  return geo
}

/** Concatenate geometries into one, offsetting indices and optionally adding draw groups. */
export function mergeGeometries(geos: BufferGeometry[], useGroups = false): BufferGeometry {
  const out = new BufferGeometry()
  if (!geos.length) return out
  const indexed = geos[0].index !== null
  const names = Object.keys(geos[0].attributes)
  const arrays: Record<string, Float32Array> = {}
  const sizes: Record<string, number> = {}
  for (const name of names) {
    sizes[name] = geos[0].attributes[name].itemSize
    let total = 0
    for (const geo of geos) total += geo.attributes[name].count * sizes[name]
    arrays[name] = new Float32Array(total)
  }
  const indices: number[] = []
  let vertexOffset = 0
  let indexOffset = 0
  for (let g = 0; g < geos.length; g++) {
    const geo = geos[g]
    for (const name of names) {
      const attr = geo.attributes[name]
      if (!attr) continue
      arrays[name].set(attr.array as ArrayLike<number>, vertexOffset * sizes[name])
    }
    const count = geo.attributes.position.count
    if (indexed && geo.index) {
      const idx = geo.index.array as ArrayLike<number>
      for (let i = 0; i < idx.length; i++) indices.push(idx[i] + vertexOffset)
      if (useGroups) out.addGroup(indexOffset, idx.length, g)
      indexOffset += idx.length
    } else {
      for (let i = 0; i < count; i++) indices.push(vertexOffset + i)
      if (useGroups) out.addGroup(indexOffset, count, g)
      indexOffset += count
    }
    vertexOffset += count
  }
  for (const name of names) {
    out.setAttribute(name, new BufferAttribute(arrays[name], sizes[name]))
  }
  if (indexed) out.setIndex(indices)
  return out
}

/** Normalize and merge geometries for one material (fills missing uv/normal/color). */
export function mergeGeometryParts(parts: Array<BufferGeometry | null | undefined>): BufferGeometry {
  const list = parts.filter((p): p is BufferGeometry => !!p)
  for (const geo of list) {
    if (!geo.attributes.uv) {
      geo.setAttribute(
        'uv',
        new BufferAttribute(new Float32Array(geo.attributes.position.count * 2), 2)
      )
    }
    if (!geo.attributes.normal) geo.computeVertexNormals()
  }
  if (!list.length) return new BufferGeometry()
  const hasColor = list.some((g) => !!g.attributes.color)
  for (const geo of list) {
    if (hasColor && !geo.attributes.color) {
      geo.setAttribute(
        'color',
        new BufferAttribute(new Float32Array(geo.attributes.position.count * 3).fill(1), 3)
      )
    }
    for (const name of Object.keys(geo.attributes)) {
      if (!['position', 'normal', 'uv', 'color'].includes(name)) geo.deleteAttribute(name)
    }
  }
  const allIndexed = list.every((g) => g.index)
  const noneIndexed = list.every((g) => !g.index)
  const ready = allIndexed || noneIndexed ? list : list.map((g) => (g.index ? g.toNonIndexed() : g))
  return mergeGeometries(ready, false)
}

/** Convert a kernel geometry into the flat `MeshGeometry` the renderer draws. */
export function toMeshGeometry(geo: BufferGeometry): {
  vertices: Float32Array
  normals?: Float32Array
  uv?: Float32Array
  vertexColors?: Float32Array
  indices?: number[]
} {
  const position = geo.attributes.position
  const normal = geo.attributes.normal
  const uv = geo.attributes.uv
  const color = geo.attributes.color
  return {
    vertices: new Float32Array(position.array as ArrayLike<number>),
    normals: normal ? new Float32Array(normal.array as ArrayLike<number>) : undefined,
    uv: uv ? new Float32Array(uv.array as ArrayLike<number>) : undefined,
    vertexColors: color ? new Float32Array(color.array as ArrayLike<number>) : undefined,
    indices: geo.index ? Array.from(geo.index.array as ArrayLike<number>) : undefined,
  }
}
