/**
 * The element factories are generated from `HTML_TAGS`; this test is the
 * runtime half of that contract. A tag added to the canonical list without
 * regenerating `elements.ts` fails here instead of failing at a user's JSX
 * call site with "div is not defined".
 */

import { describe, expect, it } from 'vitest'
import { HTML_TAGS } from '@rasenjs/core/html-tags'
import * as elements from './elements'

describe('element factories', () => {
  it('exports one factory per canonical HTML tag', () => {
    const factories = elements as unknown as Record<string, unknown>
    for (const tag of HTML_TAGS) {
      expect(typeof factories[tag], `missing factory for <${tag}>`).toBe('function')
    }
  })

  it('does not export a factory for a tag outside the canonical list', () => {
    const canonical = new Set<string>(HTML_TAGS)
    for (const name of Object.keys(elements)) {
      if (name === 'INTRINSIC_TAGS') continue
      expect(canonical.has(name), `unexpected factory ${name}`).toBe(true)
    }
  })
})
