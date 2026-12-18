/**
 * `?show=mats` — the material showcase, ported from the original
 * `showcaseMaterials()` in `src/render/materials/showcase.js`.
 *
 * Every catalog material gets a vertical panel, a horizontal floor and a
 * sphere, laid out in a 10-column grid. The triplanar set (gunmetal, anodized
 * black, polymer, rubber, carbon, glove fabric, armour) draws its sphere with
 * the original's object-space triplanar projection. A decal wall (paint_blue +
 * concrete) shows every decal, label and number texture.
 *
 * URL params:
 *   ?only=<comma list>   show only the named materials (and/or `decals`)
 *   ?wet=<n>             override the scene wetness
 */

import { com, type Mountable } from '@rasenjs/core'
import type { GfxNode } from '@rasenjs/gfx'
import type { ShowcaseModule, ShowcaseView } from './types'
import {
  decal,
  decalNames,
  getMaterial,
  label,
  materialNames,
  number,
  Surface,
  surfaceEnv,
  type DecalTexture,
  type MaterialSpec,
} from '../materials/index.ts'
import { Decal } from '../materials/decal-surface.tsx'
import { uvPlaneGeometry, uvSphereGeometry } from '../materials/geometry.ts'

/** Materials the original draws with the triplanar projection. */
const TRIPLANAR = new Set([
  'gunmetal',
  'anodized_black',
  'polymer_black',
  'polymer_tan',
  'rubber',
  'carbon',
  'glove_fabric',
  'armor_white',
  'armor_orange',
])

const params = new URLSearchParams(location.search)
const onlyParam = params.get('only')
const only = onlyParam ? onlyParam.split(',').filter(Boolean) : null
const showDecals = !only || only.includes('decals')
const materialList = only ? only.filter((name) => name !== 'decals') : materialNames()
const columns = only ? Math.max(1, materialList.length) : 10
const spacing = 1.9
const rowSpacing = 3.6
const gridWidth = columns * spacing

const WALL_WIDTH = 8.4
const WALL_HEIGHT = 3.3
const DECAL_HEIGHT = 0.62
const DECAL_Z = -0.996
const WALL_Z = -1
const WALL_BACK_Z = -1.01

const sphereGeometry = uvSphereGeometry(0.42, 48, 32)
const panelGeometry = uvPlaneGeometry(1.5, 1.5, false)
const floorGeometry = uvPlaneGeometry(1.5, 1.5, true)
const wallGeometry = uvPlaneGeometry(WALL_WIDTH, WALL_HEIGHT, false)

/** The original passes `doubleSide` for glass and chainlink. */
function materialFor(name: string): string | MaterialSpec {
  if (name.startsWith('glass') || name === 'chainlink') {
    const base = getMaterial(name)
    return { ...base, doubleSide: true }
  }
  return name
}

function cameraFor(): { cam: [number, number, number]; target: [number, number, number] } {
  if (only && materialList.length) {
    return {
      cam: [0.25 * gridWidth, 1.5, 2.6 + gridWidth * 0.42],
      target: [0, 0.62, 0.5],
    }
  }
  if (showDecals && only && !materialList.length) {
    return {
      cam: [WALL_WIDTH / 2, 1.7, 7.2],
      target: [WALL_WIDTH / 2, 1.6, -1],
    }
  }
  return { cam: [0, 9.5, 12], target: [0, 0, -7] }
}

function buildItems(): Mountable<GfxNode>[] {
  const items: Mountable<GfxNode>[] = []

  materialList.forEach((name, index) => {
    const x = ((index % columns) - (columns - 1) / 2) * spacing
    const z = -Math.floor(index / columns) * rowSpacing
    const floorZ = z + 1.1
    const sphereZ = z + 1.25
    const material = materialFor(name)
    items.push(<Surface material={material} geometry={panelGeometry} x={x} y={0.76} z={z} />)
    items.push(<Surface material={material} geometry={floorGeometry} x={x} y={0.012} z={floorZ} />)
    items.push(
      <Surface
        material={material}
        geometry={sphereGeometry}
        x={x}
        y={0.46}
        z={sphereZ}
        triplanar={TRIPLANAR.has(name)}
      />
    )
  })

  if (showDecals) {
    const wallX = only && !materialList.length ? 0 : gridWidth / 2 + 5.5
    const wallY = WALL_HEIGHT / 2
    const concreteX = wallX + WALL_WIDTH
    items.push(<Surface material="paint_blue" geometry={wallGeometry} x={wallX} y={wallY} z={WALL_Z} />)
    items.push(<Surface material="concrete" geometry={wallGeometry} x={concreteX} y={wallY} z={WALL_BACK_Z} />)

    let cursorX = -WALL_WIDTH / 2 + 0.25
    let rowY = WALL_HEIGHT - 0.75
    const place = (texture: DecalTexture, height: number): void => {
      const width = height * texture.aspect
      if (cursorX + width > WALL_WIDTH * 1.5 - 0.2) return
      if (cursorX < WALL_WIDTH / 2 && cursorX + width > WALL_WIDTH / 2 - 0.15) {
        cursorX = WALL_WIDTH / 2 + 0.25
      }
      const px = wallX + cursorX + width / 2
      const py = rowY + height / 2
      items.push(<Decal decal={texture} width={width} height={height} x={px} y={py} z={DECAL_Z} />)
      cursorX += width + 0.14
    }

    const rows = [decalNames.slice(0, 9), decalNames.slice(9, 17), decalNames.slice(17)]
    rows.forEach((row, rowIndex) => {
      cursorX = -WALL_WIDTH / 2 + 0.25
      rowY = WALL_HEIGHT - 0.75 - rowIndex * 0.78
      row.forEach((name) => place(decal(name), DECAL_HEIGHT))
    })

    cursorX = -WALL_WIDTH / 2 + 0.25
    rowY = WALL_HEIGHT - 0.75 - 3 * 0.78 - 0.05
    place(label('SALTLINE TERMINAL  B4-0271', { color: 'white' }), 0.3)
    place(label('MAX GROSS 30480 KG', { color: 'yellow', distress: 0.6 }), 0.22)
    place(label('DANGER', { color: 'red', distress: 0.2 }), 0.3)
    place(label('KEEP CLEAR', { color: 'black', font: 'sans' }), 0.25)
    place(number(4), 0.3)
    place(number(7), 0.3)
  }

  return items
}

const Scene = com((): Mountable<GfxNode> => {
  const items = buildItems()
  return <group children={items} />
})

/** Showcase registration for `?show=mats`. */
export const matsShowcase: ShowcaseModule = {
  Scene,
  view: (): ShowcaseView => {
    const wetParam = params.get('wet')
    if (wetParam !== null) surfaceEnv.wet = +wetParam
    const { cam, target } = cameraFor()
    return { cam, target, update: () => {} }
  },
}
