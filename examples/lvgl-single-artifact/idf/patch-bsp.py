#!/usr/bin/env python3
"""Apply the BSP changes this project depends on.

The board BSP ships a single LVGL draw buffer of 40 lines. On this device the
panel link is the second half of the frame budget, and 40 lines means eight
window commands and eight DMA transfers per full-screen refresh. Raising it to
60 lines measured 25.8 ms -> 19.6 ms of post-draw time (fps 22.2 -> 25.9);
80 lines was slightly worse again (20.9 ms) because each transfer gets longer
and the granularity coarser, so 60 is the measured optimum rather than a guess.

Double buffering at 20x2 lines was tried and measured *worse* (fps 15.8): the
flush count doubles and that costs more than the overlap saves.

The patch is idempotent: a tree that already carries it is left alone.
"""
import sys
from pathlib import Path

LINES_OLD = "#define BSP_LVGL_DRAW_BUFFER_LINES 40"
LINES_NEW = "#define BSP_LVGL_DRAW_BUFFER_LINES 60"

COMMENT_OLD = """        // ⚠ C3 无 PSRAM,DMA 只能用内部 RAM。40 行单缓冲约 19.2KB，
        // 可减少窗口命令和队列提交次数；仍保留单缓冲，避免双缓冲挤压音频/Wi-Fi。"""

COMMENT_NEW = """        // ⚠ C3 无 PSRAM，DMA 只能用内部 RAM。60 行单缓冲约 28.8KB。
        // 实测(240x320 RGB565 画布，2 bands):40 行 gap=25.8ms / fps=22.2，
        // 60 行 gap=19.6ms / fps=25.9，80 行 gap=20.9ms / fps=25.0。
        // 行数越多窗口命令越少，但超过 60 行后单次 DMA 变长、颗粒度变粗，反而略慢。
        // 双缓冲(20 行 x2)更差:fps 15.8，flush 次数翻倍抵消了重叠收益。"""


def main() -> int:
    if len(sys.argv) != 2:
        print("usage: patch-bsp.py <bsp_display_lvgl.c>", file=sys.stderr)
        return 2
    path = Path(sys.argv[1])
    if not path.is_file():
        print(f"not found: {path}", file=sys.stderr)
        return 1
    text = path.read_text()
    if LINES_NEW in text:
        print(f"already patched: {path}")
        return 0
    if LINES_OLD not in text:
        print(f"anchor {LINES_OLD!r} not found in {path}", file=sys.stderr)
        return 1
    text = text.replace(LINES_OLD, LINES_NEW, 1)
    # The comment is cosmetic; a tree whose comment has drifted still gets the
    # functional change, so a miss here is not an error.
    text = text.replace(COMMENT_OLD, COMMENT_NEW, 1)
    path.write_text(text)
    print(f"patched: {path}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
