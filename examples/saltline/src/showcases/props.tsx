/**
 * The `props` showcase — the original's `showcaseProps(context)` from
 * `src/world/props/props.js`.
 *
 * Lays every registered prop out in rows (wrapping at 26 m), builds each with
 * `{ seed: 7, doors: 0.6 }` for containers, and frames the grid from the
 * front-left. `?names=a,b,c` restricts the list, matching the original's
 * `context.params.names`.
 */

import { com, each, type Mountable } from '@rasenjs/core'
import type { GfxNode } from '@rasenjs/gfx'
import type { ShowcaseModule } from './types'
import { Surface } from '../materials/index.ts'
import { Decal } from '../materials/decal-surface.tsx'
import { buildProp, PROP_SIZES, type PropDecal, type PropPart } from '../port/props/index.ts'

interface LayoutEntry {
  name: string
  x: number
  z: number
}

interface Layout {
  entries: LayoutEntry[]
  cam: [number, number, number]
  target: [number, number, number]
}

function computeLayout(): Layout {
  const params = new URLSearchParams(location.search)
  const namesParam = params.get('names')
  const names = namesParam ? namesParam.split(',') : Object.keys(PROP_SIZES)
  let t = 0
  let n = 0
  let s = 0
  let o = 0
  const entries: LayoutEntry[] = []
  for (const name of names) {
    const c = PROP_SIZES[name] || [1, 1, 1]
    if (t + c[0] > 26) {
      t = 0
      n += s + 1.5
      s = 0
    }
    entries.push({ name, x: t + c[0] / 2, z: n })
    t += c[0] + 1
    s = Math.max(s, c[2])
    o = Math.max(o, t)
  }
  const r = Math.min(o, 26) / 2
  return {
    entries,
    cam: [r - 4, 2.2, n + s + 6],
    target: [r, 1, n / 2],
  }
}

const LAYOUT = computeLayout()

interface PlacedProp {
  x: number
  z: number
  parts: PropPart[]
  decals: PropDecal[]
}

let built: PlacedProp[] | null = null

function buildAll(): PlacedProp[] {
  if (built) return built
  built = LAYOUT.entries.map((entry) => {
    const prop = buildProp(entry.name, {
      seed: 7,
      doors: entry.name.startsWith('container') ? 0.6 : 0,
    })
    return { x: entry.x, z: entry.z, parts: prop.parts, decals: prop.decals ?? [] }
  })
  return built
}

const PropsScene = com((): Mountable<GfxNode> => {
  const placed = buildAll()
  return (
    <group>
      {each(placed, (prop) => {
        const x = prop.x
        const z = prop.z
        return (
          <group x={x} z={z}>
            {each(prop.parts, (part) => {
              const material = part.material
              const geometry = part.geometry
              return <Surface material={material} geometry={geometry} />
            })}
            {each(prop.decals, (decal) => {
              const texture = decal.texture
              const width = decal.width
              const height = decal.height
              const x = decal.x
              const y = decal.y
              const z = decal.z
              const rotationX = decal.rotationX ?? 0
              const rotationY = decal.rotationY ?? 0
              const rotationZ = decal.rotationZ ?? 0
              return (
                <Decal
                  decal={texture}
                  width={width}
                  height={height}
                  x={x}
                  y={y}
                  z={z}
                  rotationX={rotationX}
                  rotationY={rotationY}
                  rotationZ={rotationZ}
                />
              )
            })}
          </group>
        )
      })}
    </group>
  )
})

/** Showcase registration for `?show=props`. */
export const propsShowcase: ShowcaseModule = {
  Scene: PropsScene,
  view: () => ({ cam: LAYOUT.cam, target: LAYOUT.target }),
}
