/**
 * DOM 组件
 */

export { domContext } from './dom-context'
export { element, element as h, tag } from './element'
export type { ElementProps, HTMLTagName } from './element'
export { html } from './html'
export { text } from './text'
export type { TextProps } from './text'
export { Fragment, fragment, f } from './fragment'
export { each, repeat } from './each'
export { when } from './when'
export { match, switchCase } from './match'
export { show } from './show'
export { transition, fade, slide, scale } from './transition'
export type { TransitionConfig } from './transition'
export { transitionGroup, listFade, listSlide } from './transition-group'
export type { TransitionGroupConfig } from './transition-group'
export { lazy, createLazy } from './lazy'
export type { LazyConfig, CreateLazy } from './lazy'
// Every tag factory comes from the generated `elements.ts`; re-exporting the
// module wholesale keeps this barrel from drifting out of sync with
// `HTML_TAGS` the way a hand-maintained name list does.
export * from './elements'
export type { IntrinsicTag } from './elements'
