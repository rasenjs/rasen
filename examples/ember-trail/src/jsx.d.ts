/**
 * JSX type augmentation for Ember Trail — exposes the WebGL 3D components as
 * lowercase JSX tags.
 */
import type {
  BillboardProps,
  BoxProps,
  GroupProps,
  MaterialMeshProps,
  MeshProps,
  SkyboxProps,
} from '@rasenjs/gfx'

declare module '@rasenjs/dom/jsx-runtime' {
  namespace JSX {
    interface IntrinsicElements {
      mesh: MeshProps
      box: BoxProps
      billboard: BillboardProps
      group: GroupProps
      skybox: SkyboxProps
      material: MaterialMeshProps
    }
  }
}
