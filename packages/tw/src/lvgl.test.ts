import { describe, it, expect } from 'vitest'
import { resolveClasses } from './interpreter'
import { toLvglProps, fontSizeOf } from './lvgl'

/** Resolve a class string and map it to LVGL props. */
function props(classStr: string) {
  return toLvglProps(resolveClasses(classStr))
}

/** The value of one property, or undefined. */
function value(classStr: string, prop: string): string | undefined {
  return props(classStr).find((p) => p.prop === prop)?.value
}

describe('toLvglProps — layout', () => {
  it('maps flex to the layout property', () => {
    expect(value('flex', 'LV_STYLE_LAYOUT')).toBe('LV_LAYOUT_FLEX')
  })

  it('maps flex-col to the column flow', () => {
    expect(value('flex-col', 'LV_STYLE_FLEX_FLOW')).toBe('LV_FLEX_FLOW_COLUMN')
  })

  it('maps justify and items to the flex align properties', () => {
    expect(value('justify-center', 'LV_STYLE_FLEX_MAIN_PLACE')).toBe('LV_FLEX_ALIGN_CENTER')
    expect(value('items-end', 'LV_STYLE_FLEX_CROSS_PLACE')).toBe('LV_FLEX_ALIGN_END')
  })

  it('emits nothing for a class with no LVGL equivalent', () => {
    expect(props('underline')).toEqual([])
  })
})

describe('toLvglProps — spacing', () => {
  it('expands p-4 into four pad properties', () => {
    const p = props('p-4')
    expect(p.map((x) => x.prop)).toEqual([
      'LV_STYLE_PAD_TOP',
      'LV_STYLE_PAD_BOTTOM',
      'LV_STYLE_PAD_LEFT',
      'LV_STYLE_PAD_RIGHT',
    ])
    expect(p.every((x) => x.value === '16')).toBe(true)
  })

  it('maps gap to both pad axes', () => {
    expect(value('gap-2', 'LV_STYLE_PAD_ROW')).toBe('8')
    expect(value('gap-2', 'LV_STYLE_PAD_COLUMN')).toBe('8')
  })
})

describe('toLvglProps — sizing', () => {
  it('maps a pixel width', () => {
    expect(value('w-32', 'LV_STYLE_WIDTH')).toBe('128')
  })

  it('encodes a percentage with LV_PCT', () => {
    // LVGL 9 tags a percentage coordinate rather than negating it. The LVGL 8
    // convention (`-100`) silently means "parent size minus 100 pixels" here,
    // which is what made a `w-full` container render at zero width.
    expect(value('w-full', 'LV_STYLE_WIDTH')).toBe('LV_PCT(100)')
  })
})

describe('toLvglProps — color', () => {
  it('maps a background color to 8-bit channels', () => {
    expect(value('bg-blue-500', 'LV_STYLE_BG_COLOR')).toBe(
      '{ .red = 59, .green = 130, .blue = 246 }'
    )
  })

  it('sets opacity from the color alpha', () => {
    expect(value('bg-blue-500', 'LV_STYLE_BG_OPA')).toBe('255')
  })

  it('maps a text color', () => {
    expect(value('text-red-500', 'LV_STYLE_TEXT_COLOR')).toBe(
      '{ .red = 239, .green = 68, .blue = 68 }'
    )
  })
})

describe('toLvglProps — text', () => {
  it('maps a font size to the font symbol', () => {
    expect(value('text-xl', 'LV_STYLE_TEXT_FONT')).toBe('&lv_font_montserrat_20')
  })

  it('reports the font size separately for the C guard', () => {
    expect(fontSizeOf(resolveClasses('text-xl'))).toBe(20)
    expect(fontSizeOf(resolveClasses('p-4'))).toBeNull()
  })
})

describe('toLvglProps — ordering', () => {
  it('lets a later class win, as in CSS', () => {
    // `p-2` then `p-4`: the record has one paddingTop, and it is 16.
    expect(value('p-2 p-4', 'LV_STYLE_PAD_TOP')).toBe('16')
  })
})
