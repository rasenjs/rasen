# Sprite assets

The sheets in `src/` are from the **Sunnyland** pack by Ansimuz, released under
CC0 1.0 (public domain): <https://ansimuz.itch.io/sunny-land-pixel-game-art>.

`build-assets.py` turns them into `generated/assets.c` / `assets.h`: one
`uint16_t` array per frame, logical RGB565, with zero as the transparency key.
The generated files are checked in so a device build needs no image tools.

```bash
python3 assets/build-assets.py
```
