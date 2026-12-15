/**
 * JSX type augmentation for 花开富贵 — exposes the gfx 3D components as
 * lowercase JSX tags.
 */
import type { GroupProps, MeshProps } from '@rasenjs/gfx'

declare module '@rasenjs/dom/jsx-runtime' {
  namespace JSX {
    interface IntrinsicElements {
      mesh: MeshProps
      group: GroupProps
    }
  }
}
