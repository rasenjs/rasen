/**
 * Enemy rig builder and material library.
 *
 * The original builds one skinned mesh per enemy with a material array. Rasen
 * has no skinning, so the same parts are grouped per bone and per material and
 * drawn as `<Surface>` children of a `<group>` hierarchy. Geometry is authored
 * in model space and translated into bone-local space here.
 */

import { com, type Mountable } from '@rasenjs/core'
import type { GfxNode } from '@rasenjs/gfx'
import { Surface } from '../materials/index.ts'
import type { MeshGeometry } from '../tools/geometry.ts'
import { mergeSurfaceGeometries, type SurfaceGeometry } from '../materials/geometry.ts'
import { getEmissive, getMaterial, type MaterialSpec } from '../materials/index.ts'

/** One bone in an enemy skeleton (local and world offsets in metres). */
export interface BoneDef {
  name: string
  parent: string | null
  local: [number, number, number]
  world: [number, number, number]
  children: string[]
}

/** One drawable part: bone, material key and baked geometry. */
export interface RigPart {
  bone: string
  materialKey: string
  geometry: SurfaceGeometry
}

/** Complete enemy rig: bones, parts and lookup maps. */
export interface RigDef {
  bones: BoneDef[]
  boneMap: Record<string, BoneDef>
  rootBones: string[]
  parts: RigPart[]
  partsByBone: Record<string, RigPart[]>
}

interface SlotEntry {
  geometry: MeshGeometry
  tint?: readonly [number, number, number]
  shade: boolean
}

/**
 * Bake the original's per-vertex colour attribute: the part tint multiplied by
 * the normal-based shading factor (`0.74 + 0.26 * (ny * 0.5 + 0.5)`), which
 * the original's `iu.add` writes for every non-emissive part.
 */
function withVertexColors(
  geo: MeshGeometry,
  tint: readonly [number, number, number],
  shade: boolean
): SurfaceGeometry {
  const count = geo.vertices.length / 3
  const colors = new Float32Array(count * 3)
  const normals = geo.normals
  for (let i = 0; i < count; i++) {
    const shadeFactor = shade && normals ? 0.74 + 0.26 * (normals[i * 3 + 1] * 0.5 + 0.5) : 1
    colors[i * 3] = tint[0] * shadeFactor
    colors[i * 3 + 1] = tint[1] * shadeFactor
    colors[i * 3 + 2] = tint[2] * shadeFactor
  }
  return { ...geo, vertexColors: colors }
}

/** Fluent builder that assembles a `RigDef` from bone and part definitions. */
export class RigBuilder {
  bones: BoneDef[] = []
  private index: Record<string, number> = {}
  private slots = new Map<string, Map<string, SlotEntry[]>>()

  bone(name: string, parent: string | null, x = 0, y = 0, z = 0): BoneDef {
    const parentBone = parent ? this.bones[this.index[parent]] : null
    if (parent && !parentBone) throw new Error(`rig: unknown parent bone ${parent}`)
    const world: [number, number, number] = [
      x + (parentBone ? parentBone.world[0] : 0),
      y + (parentBone ? parentBone.world[1] : 0),
      z + (parentBone ? parentBone.world[2] : 0),
    ]
    const def: BoneDef = { name, parent, local: [x, y, z], world, children: [] }
    if (parentBone) parentBone.children.push(name)
    this.index[name] = this.bones.length
    this.bones.push(def)
    return def
  }

  add(
    boneName: string,
    materialKey: string,
    geometry: MeshGeometry,
    tint?: readonly [number, number, number],
    shade = true
  ): this {
    const bone = this.bones[this.index[boneName]]
    if (!bone) throw new Error(`rig: unknown bone ${boneName}`)
    let boneSlots = this.slots.get(boneName)
    if (!boneSlots) {
      boneSlots = new Map()
      this.slots.set(boneName, boneSlots)
    }
    let list = boneSlots.get(materialKey)
    if (!list) {
      list = []
      boneSlots.set(materialKey, list)
    }
    list.push({ geometry, tint, shade })
    return this
  }

  build(): RigDef {
    const parts: RigPart[] = []
    const partsByBone: Record<string, RigPart[]> = {}
    for (const bone of this.bones) {
      const boneSlots = this.slots.get(bone.name)
      if (!boneSlots) continue
      const list: RigPart[] = []
      for (const [materialKey, entries] of boneSlots) {
        const colored: SurfaceGeometry[] = entries.map((entry) =>
          entry.tint
            ? withVertexColors(entry.geometry, entry.tint, entry.shade)
            : (entry.geometry as SurfaceGeometry)
        )
        const geometry =
          colored.length === 1 ? colored[0] : mergeSurfaceGeometries(colored)
        const part: RigPart = { bone: bone.name, materialKey, geometry }
        parts.push(part)
        list.push(part)
      }
      partsByBone[bone.name] = list
    }
    const boneMap: Record<string, BoneDef> = {}
    for (const bone of this.bones) boneMap[bone.name] = bone
    const rootBones = this.bones
      .filter((bone) => bone.parent === null)
      .map((bone) => bone.name)
    return { bones: this.bones, boneMap, rootBones, parts, partsByBone }
  }
}

const materialCache = new Map<string, MaterialSpec>()

function tintKey(tint: readonly [number, number, number]): string {
  return `${tint[0].toFixed(3)},${tint[1].toFixed(3)},${tint[2].toFixed(3)}`
}

/** A catalog material multiplied by the original's per-part vertex tint. */
function tintedMaterial(
  baseName: string,
  tint: readonly [number, number, number]
): string {
  const key = `${baseName}:${tintKey(tint)}`
  if (!materialCache.has(key)) {
    const base = getMaterial(baseName)
    materialCache.set(key, {
      ...base,
      name: key,
      tint: [
        base.tint[0] * tint[0],
        base.tint[1] * tint[1],
        base.tint[2] * tint[2],
      ],
    })
  }
  return key
}

/** Material key for armor shell tinted by `tint`. */
export function shellMaterial(tint: readonly [number, number, number]): string {
  return tintedMaterial('armor_white', tint)
}

/** Material key for gunmetal tinted by `tint`. */
export function metalMaterial(tint: readonly [number, number, number]): string {
  return tintedMaterial('gunmetal', tint)
}

/** An unlit HDR emissive material (the original's vertex-coloured glow). */
export function glowMaterial(tint: readonly [number, number, number]): string {
  const key = `glow:${tintKey(tint)}`
  if (!materialCache.has(key)) {
    const base = getEmissive(0xffffff, 1)
    materialCache.set(key, {
      ...base,
      name: key,
      tint: [0, 0, 0],
      emissive: [tint[0], tint[1], tint[2]],
      roughness: 1,
      metalness: 0,
      normalScale: 0,
      fx: 0,
      wetP: [0, 0, 0, 0],
      macro: [0, 0, 0, 0],
    })
  }
  return key
}

/** Per-enemy lens material; the emissive array is mutated by the update loop. */
export function createLensMaterial(): MaterialSpec {
  const base = getEmissive(0xffffff, 1)
  return {
    ...base,
    name: 'enemy:lens',
    tint: [0, 0, 0],
    emissive: [8, 4, 0.7],
    roughness: 1,
    metalness: 0,
    normalScale: 0,
    fx: 0,
    wetP: [0, 0, 0, 0],
    macro: [0, 0, 0, 0],
  }
}

/** Look up a rig material key, falling back to the catalog material. */
export function getEnemyMaterial(key: string): MaterialSpec {
  const spec = materialCache.get(key)
  if (spec) return spec
  return getMaterial(key)
}

// ---------------------------------------------------------------------------
// Rig part view
// ---------------------------------------------------------------------------
//
// A rig part is one merged, vertex-coloured mesh with a bound material key.
// Both the gull and the hound draw their parts through this one component,
// so the material lookup rules live next to the rig definition itself.

/** Render one rig part's geometry with its bound material. */
export const PartView = com(
  (props: { part: RigPart; lensSpec: MaterialSpec }): Mountable<GfxNode> => {
    const part = props.part
    const geo = part.geometry
    const isLens = part.materialKey === 'lens'
    const mat = isLens ? props.lensSpec : getEnemyMaterial(part.materialKey)
    return <Surface material={mat} geometry={geo} triplanar={!isLens} />
  }
)
