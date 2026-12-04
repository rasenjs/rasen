#!/usr/bin/env python3
"""Apply the LovyanGFX fixes this project depends on.

`LGFX_Sprite::setBuffer` sizes the sprite but never tells the panel how wide a
pixel is: `_write_bits` stays 0, every `writeFillRectPreclipped` falls through
its `bits >= 8` branch, and the sprite silently draws nothing while reporting a
sane colour, clip rect and font advance. Shapes drawn straight into the buffer
are unaffected, so the failure looks like "text does not render" rather than
"the sprite is broken".

The patch is idempotent: a tree that already carries it is left alone.
"""
import sys
from pathlib import Path

MARKER = "_panel_sprite.setColorDepth(_write_conv.depth);"

OLD = """      _panel_sprite.setBuffer(buffer, w, h, &_write_conv);
      _img = _panel_sprite.getBuffer();"""

NEW = """      _panel_sprite.setBuffer(buffer, w, h, &_write_conv);
      // `Panel_Sprite::setBuffer` sizes the buffer but never tells the panel
      // how wide a pixel is. `_write_bits` stays 0, every write falls through
      // the `bits >= 8` branch, and the sprite silently draws nothing while
      // reporting a sane colour, clip rect and font advance.
      _panel_sprite.setColorDepth(_write_conv.depth);
      _img = _panel_sprite.getBuffer();"""


def main() -> int:
    if len(sys.argv) != 2:
        print("usage: patch-lovyangfx.py <LGFX_Sprite.hpp>", file=sys.stderr)
        return 2
    path = Path(sys.argv[1])
    if not path.is_file():
        print(f"not found: {path}", file=sys.stderr)
        return 1
    text = path.read_text()
    if MARKER in text:
        print(f"already patched: {path}")
        return 0
    if OLD not in text:
        print(f"anchor not found in {path}", file=sys.stderr)
        return 1
    path.write_text(text.replace(OLD, NEW, 1))
    print(f"patched: {path}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
