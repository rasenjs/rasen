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
# The generated sprite-sheet ids, if the app uses them. A game imports
# `./asset-ids`, so the module has to sit beside the lowered output.
[ -f "$HERE/asset-ids.ts" ] && cp "$HERE/asset-ids.ts" "$AOT/asset-ids.ts"
# The device scalar names (`i8`, `u8`, `i32`, `bool`, `str`, …) are ambient
# declarations: FireflyTS accepts them with no import, so the TypeScript side
# has to see them with no import too. Staged next to the app so the tree is
# self-contained and an editor opened on it type-checks.
cp "$REPO/packages/lvgl/src/aot/device-types.d.ts" "$AOT/device-types.d.ts"

# FireflyTS resolves a bare package name by walking up from the importing file
# looking for node_modules. The generated app lives in the ai-passport tree, so
# the workspace packages it imports have to be reachable from there.
mkdir -p "$PASSPORT/node_modules/@rasenjs"
for pkg in core canvas-2d lvgl reactive-signals; do
  ln -sfn "$REPO/packages/$pkg" "$PASSPORT/node_modules/@rasenjs/$pkg"
done

echo "── 2/4 FireflyTS ───────────────────────────"
bun "$FIREFLY/src/cli/fireflyc.ts" "$AOT/app.ts" \
  --target=esp32c3 --lib --exceptions --features=input --emit=asm -o "$AOT/app"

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
# The sprite sheets. Regenerated from `assets/src/*.png` by
# `assets/build-assets.py`; checked in so the device build needs no image tools.
cp "$HERE/assets/generated/assets.c" "$CANVAS_DST/src/"
cp "$HERE/assets/generated/assets.h" "$CANVAS_DST/include/"
# The component registration used to live only in the device tree, which is
# disposable: losing it cost a rebuild-from-scratch to rediscover. Generated
# here so a clean checkout stages everything it needs.
cat > "$CANVAS_DST/CMakeLists.txt" <<'CMAKE'
idf_component_register(
    SRCS "src/rasen_canvas.cpp" "src/assets.c"
    INCLUDE_DIRS "include"
    REQUIRES lvgl__lvgl lovyangfx esp_timer
)
CMAKE
cat > "$CANVAS_DST/idf_component.yml" <<'YML'
dependencies:
  lvgl/lvgl: "*"
YML

# LovyanGFX has no entry in the Espressif component registry, so the device
# tree gets a plain clone registered as a local component. An earlier revision
# trimmed the CJK fonts out of `lgfx_fonts.cpp` to save flash; 8 MB holds the
# full copy, so the clone is stock except for the glyph fix patched below.
LOVYAN="$PASSPORT/components/lovyangfx"
if [ ! -f "$LOVYAN/src/lgfx/v1_init.hpp" ]; then
  git clone --depth 1 https://github.com/lovyan03/LovyanGFX.git "$LOVYAN"
  rm -f "$LOVYAN/CMakeLists.txt"
  cat > "$LOVYAN/CMakeLists.txt" <<'CMAKE'
# The source list is the upstream esp-idf board file's: explicit rather than
# globbed so unused groups can be discarded by the linker. The REQUIRES are
# upstream's for IDF >= 5.1.
file(GLOB LOVYAN_SRCS "src/*.cpp" "src/lgfx/v1/*.cpp" "src/lgfx/v1/panel/*.cpp" "src/lgfx/v1/touch/*.cpp" "src/lgfx/v1/platforms/*.cpp")
file(GLOB LOVYAN_UTIL_SRCS "src/lgfx/Fonts/efont/*.c" "src/lgfx/utility/*.c")
idf_component_register(
    SRCS ${LOVYAN_SRCS} ${LOVYAN_UTIL_SRCS}
    INCLUDE_DIRS "src"
    REQUIRES nvs_flash efuse esp_lcd driver esp_timer esp_mm bootloader_support
)
CMAKE
fi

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
    INCLUDE_DIRS "." "aot" "aot/ffrt/regex"
    # `heap.c` does `#include "regex.h"`. Without this directory on the path the
    # quoted include falls through to the toolchain's regex.h, which pulls in
    # off_t and declares nothing FireflyTS expects.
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
