#!/usr/bin/env bash
# Cross-compile LVGL for the ESP32-C3 and archive it.
#
#   ./build-lvgl-c3.sh <lvgl-checkout> [output-dir]
#
# LVGL is 463 source files; compiling them one at a time with a shell loop is
# slow but needs no build system, and the result is cached so it only happens
# once per checkout. The archive is what `examples/lvgl-single-artifact` links
# against.
#
# The configuration is the one the example needs: 16-bit colour, flex layout,
# and the widget set the lowering can emit. Anything not enabled here shows up
# as an undefined symbol at link time rather than as a silent no-op.
set -euo pipefail

LVGL="${1:?usage: build-lvgl-c3.sh <lvgl-checkout> [output-dir]}"
OUT="${2:-$LVGL/build-c3}"
TC="${RISCV_TC:-$HOME/.espressif/tools/riscv32-esp-elf/esp-14.2.0_20251107/riscv32-esp-elf/bin/riscv32-esp-elf-}"
GCC="${TC}gcc"
AR="${TC}ar"
MARCH="-march=rv32imc_zicsr_zifencei -mabi=ilp32"
# LV_CONF_PATH, not LV_CONF_INCLUDE_SIMPLE: the latter resolves "lv_conf.h"
# relative to the including file, which finds LVGL's own template before the
# board's config. An absolute path removes the ambiguity.
CONF="${LV_CONF:-$(dirname "$LVGL")/lv_conf.h}"
CFLAGS="$MARCH -Os -ffunction-sections -fdata-sections -DLV_CONF_PATH=\"$CONF\" -I $LVGL -I $LVGL/.."

mkdir -p "$OUT/obj"
echo "── compiling LVGL for esp32c3 ──────────────"
n=0
total=$(find "$LVGL/src" -name '*.c' | wc -l | tr -d ' ')
find "$LVGL/src" -name '*.c' | while read -r src; do
  obj="$OUT/obj/$(echo "${src#$LVGL/src/}" | tr '/' '_' | sed 's/\.c$/.o/')"
  [ -f "$obj" ] && continue
  "$GCC" $CFLAGS -c "$src" -o "$obj" 2>/dev/null || {
    echo "  failed: ${src#$LVGL/}"
    continue
  }
  n=$((n + 1))
  [ $((n % 50)) -eq 0 ] && echo "  $n / $total"
done

echo "── archiving ───────────────────────────────"
rm -f "$OUT/liblvgl.a"
"$AR" rcs "$OUT/liblvgl.a" "$OUT"/obj/*.o
echo "  $(ls "$OUT"/obj/*.o | wc -l | tr -d ' ') objects → $OUT/liblvgl.a"
