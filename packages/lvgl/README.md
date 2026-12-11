# @rasenjs/lvgl

The embedded target: LVGL widgets and a Canvas 2D surface, compiled **ahead of
time** to machine code. There is no JavaScript engine on the device.

```bash
rasen-lower app.tsx -o app.ts     # .tsx → plain TypeScript + a C style table
fireflyc app.ts --target=esp32c3  # TypeScript → RISC-V assembly
idf.py build flash                # ESP-IDF assembles and links
```

A hello-world firmware is ~1 KB of user code. The same source runs on a
240x320 panel at 22 fps with a 3-button ADC ladder and no touchscreen — see
`examples/lvgl-single-artifact` in the repository root.

## Why ahead of time

An interpreter on an ESP32-C3 costs 200-300 KB of RAM before your first widget,
and the device has ~234 KB free after boot. Compiling instead means the widget
tree is a sequence of `lv_obj_create` calls, a prop that reads a signal is a
binding, and the only runtime is the part that cannot be a static call:
signals, the focus ring, and GC roots.

## Components

| Component | LVGL widget |
| --- | --- |
| `div` | `lv_obj` |
| `label`, `text` | `lv_label` |
| `button` | `lv_button` |
| `image` | `lv_image` |
| `slider` | `lv_slider` |
| `lvSwitch` | `lv_switch` |
| `checkbox` | `lv_checkbox` |
| `textarea` | `lv_textarea` |
| `arc` | `lv_arc` |
| `bar` | `lv_bar` |
| `spinner` | `lv_spinner` |
| `dropdown` | `lv_dropdown` |
| `roller` | `lv_roller` |

Tailwind-style class strings are resolved at build time into a static style
table, so a class costs no code at runtime.

## Canvas

`<canvas>` is a real drawing surface, not a widget tree: `@rasenjs/canvas-2d`
owns the scene and the traversal, and this package supplies the `Context2D`
that rasterises through LovyanGFX. The same `<rect>` / `<circle>` / `<text>`
components draw on a browser canvas and on the panel, unchanged.

The surface is banded — a full 240x320 RGB565 frame does not fit any heap
region on this chip — and each band is pushed straight to the panel. See
`docs/LVGL-SINGLE-ARTIFACT.md` for the measurements and the traps.

## Input

The board's buttons are the board's business. `onInput` is a platform callback
(FireflyTS's `CALLBACKS` registry), so an app registers a handler and the
driver resolves it by symbol:

```ts
import { onInput } from 'fireflyts'

onInput((code: number, event: number): void => {
  if (event !== EVENT_PRESS) return
  if (code === BUTTON_UP) flap()
})
```

An app that does not register one costs nothing, and the focus ring keeps the
buttons — which is what makes a paged UI usable with three buttons and no
touchscreen.

## Entry points

| Import | What it is |
| --- | --- |
| `@rasenjs/lvgl` | the component factories and `run` |
| `@rasenjs/lvgl/aot` | `lowerToTs` — the `.tsx` → TypeScript pass, for build scripts |
| `@rasenjs/lvgl/host` | the `<canvas>` host and `requestFrame` |
| `@rasenjs/lvgl/jsx-runtime` | the JSX runtime |

## License

MIT
