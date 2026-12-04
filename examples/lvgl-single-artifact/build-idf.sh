#!/usr/bin/env bash
# Build the Rasen single-artifact demo as an ESP-IDF application.
#
#   ./build-idf.sh            build
#   ./build-idf.sh --flash    build and flash
#
# The display, SPI bus, and LVGL port come from the board's BSP. Rasen only
# produces the UI: `rasen-lower` turns app.tsx into plain TypeScript plus a C
# file of static style tables, FireflyTS compiles the TypeScript to RISC-V, and
# the two are dropped into the ai-passport tree as a component.
set -euo pipefail

HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO="$(cd "$HERE/../.." && pwd)"
FIREFLY="${FIREFLYTS:-$REPO/../FireflyTS}"
PASSPORT="${AI_PASSPORT:-/tmp/ai-passport}"
IDF="${IDF_PATH:-$HOME/esp/esp-idf-v5.5.3}"

[ -d "$PASSPORT" ] || { echo "ai-passport not found at $PASSPORT (set AI_PASSPORT=)"; exit 1; }
[ -d "$FIREFLY" ] || { echo "FireflyTS not found at $FIREFLY (set FIREFLYTS=)"; exit 1; }

AOT="$PASSPORT/main/aot"
mkdir -p "$AOT"

echo "── 1/4 lower ───────────────────────────────"
APP="${RASEN_APP:-$HERE/app.tsx}"
node "$REPO/packages/lvgl/bin/rasen-lower.cjs" "$APP" -o "$AOT/app.ts" ${RASEN_NO_HOIST:+--no-hoist}
# The binding API is a real TypeScript module, not generated code: the output
# imports it, and FireflyTS links it like any other relative import.
cp "$REPO/packages/lvgl/src/aot/runtime.ts" "$AOT/rasen_lvgl.ts"
# The canvas host is a real module too: it is the `<canvas>` component, and the
# generated app imports it by relative path.
cp "$REPO/packages/lvgl/src/aot/canvas.ts" "$AOT/canvas.ts"
cp "$REPO/packages/lvgl/src/aot/canvas-host.ts" "$AOT/canvas-host.ts"

# FireflyTS resolves a bare package name by walking up from the importing file
# looking for node_modules. The generated app lives in the ai-passport tree, so
# the workspace packages it imports have to be reachable from there.
mkdir -p "$PASSPORT/node_modules/@rasenjs"
for pkg in core canvas-2d lvgl reactive-signals; do
  ln -sfn "$REPO/packages/$pkg" "$PASSPORT/node_modules/@rasenjs/$pkg"
done

echo "── 2/4 FireflyTS ───────────────────────────"
bun "$FIREFLY/src/cli/fireflyc.ts" "$AOT/app.ts" \
  --target=esp32c3 --lib --exceptions --emit=asm -o "$AOT/app"

echo "── 3/4 stage sources ───────────────────────"
cp "$AOT/app.styles.c" "$AOT/app_styles.c"
cp "$REPO/packages/lvgl/native/aot/rasen_aot.c" "$AOT/"
cp "$REPO/packages/lvgl/native/aot/rasen_aot.h" "$AOT/"
cp "$HERE/idf/aot_main.c" "$AOT/"
cp "$HERE/idf/rasen_host.c" "$AOT/"
cp "$HERE/idf/ff_port.c" "$AOT/"
cp "$HERE/idf/rasen_buttons.c" "$AOT/"
cp "$HERE/idf/CMakeLists.txt" "$AOT/"

# The canvas surface is a C++ component: LovyanGFX draws into the buffer LVGL
# allocated for the `lv_canvas` object. It lives in the repo so the device tree
# is reproducible from a clean checkout.
CANVAS_DST="$PASSPORT/components/rasen_canvas"
mkdir -p "$CANVAS_DST/src" "$CANVAS_DST/include"
cp "$REPO/packages/lvgl/native/canvas/rasen_canvas.cpp" "$CANVAS_DST/src/"
cp "$REPO/packages/lvgl/native/canvas/rasen_canvas.h" "$CANVAS_DST/include/"

# LovyanGFX ships a sprite whose write path is dead: `setBuffer` never sets the
# panel's pixel width, so every glyph is dropped. The fix is applied here
# because the component is a managed dependency and a clean checkout would
# otherwise reintroduce the bug.
# The stock BSP allocates 40 draw lines. The panel link is the second half of
# the frame budget on this device, and 60 lines measured 6.2 ms better; the
# comment in `patch-bsp.py` records the sweep.
BSP_LVGL="$PASSPORT/components/bsp/src/bsp_display_lvgl.c"
if [ -f "$BSP_LVGL" ]; then
  python3 "$HERE/idf/patch-bsp.py" "$BSP_LVGL"
fi

LOVYANGFX_SPRITE="$PASSPORT/components/lovyangfx/src/lgfx/v1/LGFX_Sprite.hpp"
if [ -f "$LOVYANGFX_SPRITE" ]; then
  python3 "$HERE/idf/patch-lovyangfx.py" "$LOVYANGFX_SPRITE"
fi

# FireflyTS runtime: the GC heap and the string helpers the generated code
# calls. Both are target-independent; they live under runtime/gc and
# runtime/esp8266 for historical reasons.
# The runtime sources include "../common/*.h" and "../regex/regex.h", so the
# directory layout has to be preserved rather than flattened: each source goes
# into a subdirectory whose parent holds `common/` and `regex/`.
mkdir -p "$AOT/ffrt/common" "$AOT/ffrt/regex" "$AOT/ffrt/gc" "$AOT/ffrt/esp8266" "$AOT/ffrt/dyn"
cp "$FIREFLY"/runtime/common/*.h "$AOT/ffrt/common/"
cp "$FIREFLY/runtime/regex/regex.c" "$FIREFLY/runtime/regex/regex.h" "$AOT/ffrt/regex/"
# `heap.c` needs two adjustments for a hosted target:
#   - it defines `free`, which collides with newlib's
#   - it takes the heap bounds from linker symbols, which ESP-IDF does not
#     provide; the port supplies them through functions instead
python3 "$HERE/idf/patch-heap.py" "$FIREFLY/runtime/gc/heap.c" "$AOT/ffrt/gc/heap.c"
cp "$FIREFLY/runtime/esp8266/str.c" "$AOT/ffrt/esp8266/"
# Floating point and BigInt: the game uses f64 for its physics, and the dynamic
# runtime references the BigInt string conversion.
cp "$FIREFLY/runtime/common/strf64.c" "$AOT/ffrt/common/"
cp "$FIREFLY/runtime/bigint/bigint.c" "$AOT/ffrt/bigint.c"
cp "$FIREFLY/runtime/dyn/dyn.c" "$AOT/ffrt/dyn/"

# Point the main component at the aot directory, keeping the stock list.
MAIN_CMAKE="$PASSPORT/main/CMakeLists.txt"
if [ ! -f "$MAIN_CMAKE.stock" ]; then
  cp "$MAIN_CMAKE" "$MAIN_CMAKE.stock"
fi
cat > "$MAIN_CMAKE" <<'CMAKE'
idf_component_register(
    SRCS "aot/aot_main.c"
         "aot/rasen_host.c"
         "aot/ff_port.c"
         "aot/rasen_buttons.c"
         "aot/app.S"
         "aot/app_styles.c"
         "aot/rasen_aot.c"
         "aot/ffrt/gc/heap.c"
         "aot/ffrt/esp8266/str.c"
         "aot/ffrt/dyn/dyn.c"
         "aot/ffrt/regex/regex.c"
         "aot/ffrt/common/strf64.c"
         "aot/ffrt/bigint.c"
    INCLUDE_DIRS "." "aot"
    REQUIRES bsp esp_timer
)
CMAKE

echo "── 4/4 idf.py build ────────────────────────"
cd "$PASSPORT"
# shellcheck disable=SC1091
. "$IDF/export.sh" >/dev/null 2>&1
idf.py build

if [ "${1:-}" = "--flash" ]; then
  PORT="$(ls /dev/cu.usbmodem* 2>/dev/null | head -1)"
  idf.py -p "$PORT" flash
fi
