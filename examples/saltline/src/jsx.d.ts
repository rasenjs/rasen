/**
 * JSX type augmentation for Saltline — exposes the gfx 3D components as
 * lowercase JSX tags.
 */
import type { GroupProps, MeshProps, MaterialMeshProps } from '@rasenjs/gfx'

declare module '@rasenjs/dom/jsx-runtime' {
  namespace JSX {
    interface IntrinsicElements {
      mesh: MeshProps
      group: GroupProps
      material: MaterialMeshProps
    }
  }
}
