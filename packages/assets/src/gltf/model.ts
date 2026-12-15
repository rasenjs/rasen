/**
 * Full GLB model loader — per-primitive meshes with vertex colours, materials,
 * textures, skinning data and the node hierarchy.
 *
 * `parseGLB` above merges every mesh into one triangle list — fine for
 * single-material props, but it drops COLOR_0, per-material roughness, node
 * transforms and skinning. This loader keeps them, which is what a scene with
 * multi-material models, a skinned rig or per-node placement needs.
 */

import { loadImage, type ImageLike } from '../common/image'

/** Material description extracted from a glTF material. */
export interface GLBMaterial {
  name?: string
  roughness: number
  metallic: number
  texture?: ImageLike
}

/** One mesh primitive, in its node's local space. */
export interface GLBPrimitive {
  name?: string
  /** Index into `GLBModel.nodes` of the node that owns this mesh. */
  node: number
  vertices: Float32Array
  normals?: Float32Array
  uvs?: Float32Array
  /** Per-vertex RGB colours (3 floats per vertex), from COLOR_0. */
  vertexColors?: Float32Array
  indices?: Uint32Array
  material?: GLBMaterial
  /** Skinning: 4 joint indices per vertex (into `skin.joints`). */
  joints?: Uint16Array
  /** Skinning: 4 weights per vertex. */
  weights?: Float32Array
}

/** A node in the glTF hierarchy (bones for a skinned model). */
export interface GLBNode {
  name?: string
  /** Parent node index, or -1 for a root. */
  parent: number
  translation: [number, number, number]
  rotation: [number, number, number, number]
  scale: [number, number, number]
  mesh?: number
}

export interface GLBSkin {
  /** Node indices of the joints, in skin order. */
  joints: number[]
  /** Inverse bind matrices, 16 floats per joint (column-major). */
  inverseBindMatrices: Float32Array
}

export interface GLBModel {
  primitives: GLBPrimitive[]
  nodes: GLBNode[]
  skin?: GLBSkin
  bounds: { min: [number, number, number]; max: [number, number, number] }
}

interface Accessor {
  bufferView: number
  componentType: number
  count: number
  type: string
  byteOffset?: number
  normalized?: boolean
}

interface BufferView {
  buffer: number
  byteOffset?: number
  byteLength: number
  byteStride?: number
}

function typeSize(type: string): number {
  switch (type) {
    case 'SCALAR': return 1
    case 'VEC2': return 2
    case 'VEC3': return 3
    case 'VEC4': return 4
    case 'MAT4': return 16
    default: return 1
  }
}

function componentSize(componentType: number): number {
  switch (componentType) {
    case 5126: return 4 // FLOAT
    case 5123: return 2 // UNSIGNED_SHORT
    case 5122: return 2 // SHORT
    case 5125: return 4 // UNSIGNED_INT
    case 5121: return 1 // UNSIGNED_BYTE
    default: return 4
  }
}

function readAccessor(
  accessor: Accessor,
  bufferViews: BufferView[],
  binData: Uint8Array,
): Float32Array | Uint16Array | Int16Array | Uint32Array | Uint8Array {
  const bv = bufferViews[accessor.bufferView]
  const baseOffset = (bv.byteOffset ?? 0) + (accessor.byteOffset ?? 0)
  const components = typeSize(accessor.type)
  const count = accessor.count
  const bytesPerComponent = componentSize(accessor.componentType)
  const stride = bv.byteStride
  const abOffset = binData.byteOffset
  const tight = !stride || stride === components * bytesPerComponent

  if (tight) {
    const start = abOffset + baseOffset
    const avail = bv.byteLength - (accessor.byteOffset ?? 0)
    switch (accessor.componentType) {
      case 5126: return new Float32Array(binData.buffer, start, Math.min(avail / 4, count * components))
      case 5123: return new Uint16Array(binData.buffer, start, Math.min(avail / 2, count * components))
      case 5122: return new Int16Array(binData.buffer, start, Math.min(avail / 2, count * components))
      case 5125: return new Uint32Array(binData.buffer, start, Math.min(avail / 4, count * components))
      case 5121: return new Uint8Array(binData.buffer, start, Math.min(avail, count * components))
      default: return new Float32Array(binData.buffer, start, Math.min(avail / 4, count * components))
    }
  }

  // Strided: read element by element.
  const out = new Float32Array(count * components)
  const view = new DataView(binData.buffer, abOffset)
  for (let i = 0; i < count; i++) {
    const base = baseOffset + i * stride
    for (let c = 0; c < components; c++) {
      const off = base + c * bytesPerComponent
      let v = 0
      switch (accessor.componentType) {
        case 5126: v = view.getFloat32(off, true); break
        case 5123: v = view.getUint16(off, true); break
        case 5122: v = view.getInt16(off, true); break
        case 5125: v = view.getUint32(off, true); break
        case 5121: v = view.getUint8(off); break
        default: v = view.getFloat32(off, true)
      }
      out[i * components + c] = v
    }
  }
  return out
}

/**
 * Read an accessor as floats, dequantising KHR_mesh_quantization attributes
 * (normalized SHORT / UNSIGNED_SHORT / UNSIGNED_BYTE) to their 0..1 or -1..1
 * range. Plain FLOAT accessors pass through unchanged.
 */
function readFloatAccessor(
  accessor: Accessor,
  bufferViews: BufferView[],
  binData: Uint8Array,
): Float32Array {
  const raw = readAccessor(accessor, bufferViews, binData)
  if (accessor.componentType === 5126) return raw as Float32Array
  const components = typeSize(accessor.type)
  const count = accessor.count
  const out = new Float32Array(count * components)
  const scale = accessor.normalized
    ? accessor.componentType === 5122
      ? 1 / 32767
      : accessor.componentType === 5123
        ? 1 / 65535
        : 1 / 255
    : 1
  for (let i = 0; i < count * components; i++) out[i] = (raw as ArrayLike<number>)[i] * scale
  return out
}

/** Normalise a COLOR_0 accessor to 3 floats per vertex. */
function readColors(
  accessor: Accessor,
  bufferViews: BufferView[],
  binData: Uint8Array,
): Float32Array {
  const raw = readAccessor(accessor, bufferViews, binData)
  const comps = typeSize(accessor.type)
  const count = accessor.count
  const out = new Float32Array(count * 3)
  const scale =
    accessor.componentType === 5126 ? 1 : accessor.normalized ? 1 / (accessor.componentType === 5123 ? 65535 : 255) : 1
  for (let i = 0; i < count; i++) {
    out[i * 3] = (raw as ArrayLike<number>)[i * comps] * scale
    out[i * 3 + 1] = (raw as ArrayLike<number>)[i * comps + 1] * scale
    out[i * 3 + 2] = (raw as ArrayLike<number>)[i * comps + 2] * scale
  }
  return out
}

/** Normalise a WEIGHTS_0 accessor to 4 floats per vertex. */
function readWeights(
  accessor: Accessor,
  bufferViews: BufferView[],
  binData: Uint8Array,
): Float32Array {
  const raw = readAccessor(accessor, bufferViews, binData)
  const count = accessor.count
  const out = new Float32Array(count * 4)
  const scale =
    accessor.componentType === 5126 ? 1 : accessor.normalized ? 1 / (accessor.componentType === 5123 ? 65535 : 255) : 1
  for (let i = 0; i < count * 4; i++) out[i] = (raw as ArrayLike<number>)[i] * scale
  return out
}

/** Decode an embedded image buffer into an image via the host adapter. */
async function decodeImage(bytes: Uint8Array, mimeType: string): Promise<ImageLike | undefined> {
  try {
    const blob = new Blob([bytes as unknown as BlobPart], { type: mimeType })
    const url = URL.createObjectURL(blob)
    try {
      return await loadImage(url)
    } finally {
      URL.revokeObjectURL(url)
    }
  } catch {
    /* texture is optional */
    return undefined
  }
}

/**
 * Load a GLB as a full model: one entry per mesh primitive with vertex
 * colours, material factors, textures and skinning data, plus the node
 * hierarchy (bones for a skinned model).
 */
export async function loadGLBModel(url: string): Promise<GLBModel> {
  const resp = await fetch(url)
  if (!resp.ok) throw new Error(`Failed to fetch GLB: ${url} (${resp.status})`)
  const buf = await resp.arrayBuffer()
  const view = new DataView(buf)
  if (view.getUint32(0, true) !== 0x46546c67) throw new Error('Invalid GLB')
  if (view.getUint32(4, true) !== 2) throw new Error('Unsupported glTF version')

  let offset = 12
  const jsonLen = view.getUint32(offset, true)
  offset += 8
  const json = JSON.parse(new TextDecoder().decode(new Uint8Array(buf, offset, jsonLen)))
  offset += jsonLen
  let binOffset = 0
  let binLen = 0
  if (offset < buf.byteLength) {
    binLen = view.getUint32(offset, true)
    offset += 8
    binOffset = offset
  }
  const binView = new Uint8Array(buf, binOffset, binLen)

  // --- nodes ---
  const nodes: GLBNode[] = (json.nodes ?? []).map((n: Record<string, unknown>) => ({
    name: n.name as string | undefined,
    parent: -1,
    translation: (n.translation as [number, number, number]) ?? [0, 0, 0],
    rotation: (n.rotation as [number, number, number, number]) ?? [0, 0, 0, 1],
    scale: (n.scale as [number, number, number]) ?? [1, 1, 1],
    mesh: n.mesh as number | undefined,
  }))
  for (let i = 0; i < nodes.length; i++) {
    const children = (json.nodes?.[i]?.children ?? []) as number[]
    for (const c of children) nodes[c].parent = i
  }

  // --- materials + textures ---
  const imageCache = new Map<number, ImageLike | undefined>()
  const loadImageAt = async (imageIdx: number): Promise<ImageLike | undefined> => {
    if (imageCache.has(imageIdx)) return imageCache.get(imageIdx)
    const img = json.images?.[imageIdx]
    let result: ImageLike | undefined
    if (img?.bufferView !== undefined) {
      const bv = json.bufferViews[img.bufferView]
      const start = bv.byteOffset ?? 0
      const bytes = binView.subarray(start, start + bv.byteLength)
      result = await decodeImage(bytes, img.mimeType ?? 'image/png')
    } else if (img?.uri) {
      const base = url.substring(0, url.lastIndexOf('/') + 1)
      result = await loadImage(base + img.uri).catch(() => undefined)
    }
    imageCache.set(imageIdx, result)
    return result
  }

  const materials: GLBMaterial[] = []
  for (const m of json.materials ?? []) {
    const pbr = m.pbrMetallicRoughness ?? {}
    let texture: ImageLike | undefined
    const texIdx = pbr.baseColorTexture?.index
    if (texIdx !== undefined) {
      const src = json.textures?.[texIdx]?.source
      if (src !== undefined) texture = await loadImageAt(src)
    }
    materials.push({
      name: m.name,
      roughness: pbr.roughnessFactor ?? 1,
      metallic: pbr.metallicFactor ?? 1,
      texture,
    })
  }

  // --- primitives ---
  const primitives: GLBPrimitive[] = []
  let minX = Infinity, minY = Infinity, minZ = Infinity
  let maxX = -Infinity, maxY = -Infinity, maxZ = -Infinity

  for (let nodeIdx = 0; nodeIdx < nodes.length; nodeIdx++) {
    const node = nodes[nodeIdx]
    if (node.mesh === undefined) continue
    const mesh = json.meshes?.[node.mesh]
    if (!mesh) continue
    for (const prim of mesh.primitives ?? []) {
      const attrs = prim.attributes ?? {}
      const posAcc = json.accessors[attrs.POSITION]
      const pos = readFloatAccessor(posAcc, json.bufferViews, binView)
      const count = posAcc.count
      const vertices = new Float32Array(count * 3)
      for (let i = 0; i < count; i++) {
        const x = pos[i * 3], y = pos[i * 3 + 1], z = pos[i * 3 + 2]
        vertices[i * 3] = x
        vertices[i * 3 + 1] = y
        vertices[i * 3 + 2] = z
        if (x < minX) minX = x; if (x > maxX) maxX = x
        if (y < minY) minY = y; if (y > maxY) maxY = y
        if (z < minZ) minZ = z; if (z > maxZ) maxZ = z
      }
      const normals = attrs.NORMAL !== undefined
        ? readFloatAccessor(json.accessors[attrs.NORMAL], json.bufferViews, binView)
        : undefined
      const uvs = attrs.TEXCOORD_0 !== undefined
        ? readFloatAccessor(json.accessors[attrs.TEXCOORD_0], json.bufferViews, binView)
        : undefined
      const vertexColors = attrs.COLOR_0 !== undefined
        ? readColors(json.accessors[attrs.COLOR_0], json.bufferViews, binView)
        : undefined
      let indices: Uint32Array | undefined
      if (prim.indices !== undefined) {
        const raw = readAccessor(json.accessors[prim.indices], json.bufferViews, binView)
        indices = raw instanceof Uint32Array ? raw : Uint32Array.from(raw as ArrayLike<number>)
      }
      const joints = attrs.JOINTS_0 !== undefined
        ? Uint16Array.from(readAccessor(json.accessors[attrs.JOINTS_0], json.bufferViews, binView) as ArrayLike<number>)
        : undefined
      const weights = attrs.WEIGHTS_0 !== undefined
        ? readWeights(json.accessors[attrs.WEIGHTS_0], json.bufferViews, binView)
        : undefined
      primitives.push({
        name: mesh.name,
        node: nodeIdx,
        vertices,
        normals,
        uvs,
        vertexColors,
        indices,
        material: prim.material !== undefined ? materials[prim.material] : undefined,
        joints,
        weights,
      })
    }
  }

  // --- skin ---
  let skin: GLBSkin | undefined
  if (json.skins?.length) {
    const s = json.skins[0]
    const ibmAcc = json.accessors[s.inverseBindMatrices]
    const ibm = ibmAcc
      ? (readAccessor(ibmAcc, json.bufferViews, binView) as Float32Array)
      : new Float32Array(s.joints.length * 16)
    skin = { joints: s.joints, inverseBindMatrices: ibm }
  }

  return {
    primitives,
    nodes,
    skin,
    bounds: { min: [minX, minY, minZ], max: [maxX, maxY, maxZ] },
  }
}
