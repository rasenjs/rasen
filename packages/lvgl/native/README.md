# Rasen LVGL native

The C and C++ the generated code links against. Two pieces:

```
native/
├── aot/       the runtime the compiled module calls
│   ├── rasen_aot.c/.h   signals, observers, the focus ring
│   └── lvgl.d.ts        the same functions, declared for hand-written TS
└── canvas/    the Canvas 2D surface
    ├── rasen_canvas.cpp/.h   LovyanGFX rasteriser, banded, pushed straight to the panel
```

## `aot/`

The lowering emits direct `lv_*` calls, so most of what a component does needs
no runtime at all. What is left is the part that cannot be a static call:

- **Signals.** `ref()` becomes a handle into a C-side cell, and a prop that
  reads one becomes a binding. `rasen_signal_new` / `_get` / `_set` own the
  cell and the observer list.
- **The focus ring.** Three buttons and no touchscreen means something has to
  decide which widget a key press belongs to. `rasen_focus_*` is that.
- **GC roots.** A signal handle points at a GC-managed object, and the C side
  holds it in a static slot the collector cannot scan, so the runtime keeps its
  own root table.

`lvgl.d.ts` declares the same functions for a `.tsx` that calls them by hand.
The lowering does not need it — it emits the declarations it uses — but a
hand-written module does.

## `canvas/`

`@rasenjs/canvas-2d` draws through a `Context2D` and never touches the DOM, so
the only thing a host supplies is an object with those methods. On this target
that object is `src/aot/canvas.ts`, and every method is a `declare function`
into `rasen_canvas.cpp`.

The surface is **banded**: a full 240x320 RGB565 frame is 153,600 B and no heap
region on an ESP32-C3 can serve a block that large, so the scene is drawn once
per band into one of two buffers and each band is pushed to the panel directly.
`docs/LVGL-SINGLE-ARTIFACT.md` in the repository root records why the bands
bypass LVGL, why the buffer alternates on a counter rather than the band index,
and what the frame budget actually is.

## Building

There is nothing to build here. These files are staged into the firmware tree
by the example's build script — see
`examples/lvgl-single-artifact/build-idf.sh`, which copies them next to the
generated assembly and lets ESP-IDF compile them.
