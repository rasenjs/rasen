/**
 * The canvas scene tags, as JSX intrinsic elements.
 *
 * A `<canvas>` is a nested scene, not a list of host widgets: `<rect>` in there
 * is a canvas-2d component, not an SVG element. The names overlap with the ones
 * a browser already owns, so every host that renders a canvas has to say what
 * they mean for its scene — that is this map, and it is the reason the type
 * lives here rather than in each host.
 *
 * A host merges it into its own `IntrinsicElements`:
 *
 * ```ts
 * export interface IntrinsicElements
 *   extends WidgetIntrinsicElements, CanvasIntrinsicElements {}
 * ```
 *
 * Three tags — `arc`, `image`, `text` — are also widget names. A host that has
 * both keeps both under one tag with a union, because which meaning applies is
 * decided by whether the tag sits inside a `<canvas>`, and JSX has no way to
 * say that.
 */
import type { ArcProps } from './components/arc'
import type { ArrowProps } from './components/arrow'
import type { CircleProps } from './components/circle'
import type { EllipseProps } from './components/ellipse'
import type { GroupProps } from './components/group'
import type { ImageProps } from './components/image'
import type { LineProps } from './components/line'
import type { PathProps } from './components/path'
import type { PolygonProps } from './components/polygon'
import type { QuadProps } from './components/quad'
import type { RectProps } from './components/rect'
import type { RingProps } from './components/ring'
import type { SpriteProps } from './components/sprite'
import type { StarProps } from './components/star'
import type { TextProps } from './components/text'
import type { WedgeProps } from './components/wedge'

export type CanvasIntrinsicElements = {
  rect: RectProps
  circle: CircleProps
  ellipse: EllipseProps
  arc: ArcProps
  ring: RingProps
  star: StarProps
  wedge: WedgeProps
  polygon: PolygonProps
  quad: QuadProps
  arrow: ArrowProps
  line: LineProps
  path: PathProps
  image: ImageProps
  sprite: SpriteProps
  group: GroupProps
  text: TextProps
}
