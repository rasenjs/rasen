#!/usr/bin/env python3
"""Turn the sprite sheets in `src/` into a C table the canvas can blit.

The device has no filesystem and no decoder, and its canvas buffer holds
*logical* RGB565 as a native `uint16_t` (see `swap565` in rasen_canvas.cpp —
the flush byte-swaps the whole band). So an asset is simply that: a `uint16_t`
array, plus the width and height the blitter needs to index it.

Transparency is a colour key rather than a mask. A key costs one compare per
pixel; a mask costs a second array, a second read and a branch that the same
compare would have made anyway. The key is zero, which is the cheapest compare
there is, and the script *checks* that no opaque pixel quantises to it — so a
future asset cannot silently get holes punched in it.

The sprites are the Sunnyland pack by Ansimuz, CC0 1.0 (public domain):
https://ansimuz.itch.io/sunny-land-pixel-game-art
"""
import os
import struct
import zlib

HERE = os.path.dirname(os.path.abspath(__file__))
SRC = os.path.join(HERE, 'src')
OUT = os.path.join(HERE, 'generated')

# name, file, frames across, frame width, frame height
SHEETS = [
    ('foxy_run',   'Foxy_run.png',    6, 33, 32),
    ('foxy_idle',  'Foxy_idle.png',   4, 33, 32),
    ('foxy_jump',  'Foxy_jump.png',   2, 33, 32),
    ('foxy_climb', 'Foxy_climb.png',  4, 33, 32),
    ('eagle',      'eagle_attack.png', 4, 40, 41),
]

# The value the blitter skips. Zero is the cheapest key there is — a compare
# against zero, no load of a second constant — and it is unambiguous here
# because no sprite has a pixel that is *pure* black: the Sunnyland outline is
# #1a1c2c, which quantises to 0x18C5. The converter enforces that, so an asset
# that did contain #000000 fails the build instead of getting a hole.
KEY = 0x0000


def read_png(path):
    """Decode an 8-bit, non-interlaced PNG into rows of (r, g, b, a).

    Written out rather than shelled out to `sips`: the BMP that `sips` writes has
    no alpha channel, and every one of these sprites is mostly transparent, so
    the result was a black box around the fox.

    Only the subset the assets use is handled — 8 bits per channel, colour type
    2 (RGB) or 6 (RGBA), no interlace — and anything else is rejected loudly
    rather than decoded wrong.
    """
    with open(path, 'rb') as f:
        data = f.read()
    if data[:8] != b'\x89PNG\r\n\x1a\n':
        raise SystemExit('not a PNG: ' + path)
    pos = 8
    width = height = depth = colour = interlace = -1
    idat = bytearray()
    palette = None
    trns = None
    while pos < len(data):
        length = struct.unpack_from('>I', data, pos)[0]
        kind = data[pos + 4:pos + 8]
        payload = data[pos + 8:pos + 8 + length]
        pos += 12 + length
        if kind == b'IHDR':
            width, height, depth, colour, _, _, interlace = struct.unpack('>IIBBBBB', payload)
        elif kind == b'IDAT':
            idat += payload
        elif kind == b'PLTE':
            palette = payload
        elif kind == b'tRNS':
            trns = payload
        elif kind == b'IEND':
            break
    if depth != 8 or interlace != 0:
        raise SystemExit('%s: only 8-bit non-interlaced PNGs are supported' % path)
    if colour not in (2, 3, 6):
        raise SystemExit('%s: unsupported colour type %d' % (path, colour))
    channels = {2: 3, 3: 1, 6: 4}[colour]
    stride = width * channels
    raw = zlib.decompress(bytes(idat))
    out = []
    prev = bytearray(stride)
    at = 0
    for _ in range(height):
        filt = raw[at]
        at += 1
        line = bytearray(raw[at:at + stride])
        at += stride
        for i in range(stride):
            a = line[i - channels] if i >= channels else 0
            b = prev[i]
            c = prev[i - channels] if i >= channels else 0
            if filt == 1:
                line[i] = (line[i] + a) & 0xFF
            elif filt == 2:
                line[i] = (line[i] + b) & 0xFF
            elif filt == 3:
                line[i] = (line[i] + ((a + b) >> 1)) & 0xFF
            elif filt == 4:
                p = a + b - c
                pa, pb, pc = abs(p - a), abs(p - b), abs(p - c)
                pr = a if (pa <= pb and pa <= pc) else (b if pb <= pc else c)
                line[i] = (line[i] + pr) & 0xFF
            elif filt != 0:
                raise SystemExit('%s: bad filter %d' % (path, filt))
        row = []
        for x in range(width):
            i = x * channels
            if colour == 6:
                row.append((line[i], line[i + 1], line[i + 2], line[i + 3]))
            elif colour == 2:
                row.append((line[i], line[i + 1], line[i + 2], 255))
            else:
                idx = line[i]
                a = trns[idx] if trns is not None and idx < len(trns) else 255
                row.append((palette[idx * 3], palette[idx * 3 + 1], palette[idx * 3 + 2], a))
        out.append(row)
        prev = line
    return width, height, out


def to565(r, g, b):
    return ((r & 0xF8) << 8) | ((g & 0xFC) << 3) | (b >> 3)


def convert(name, png, frames, fw, fh):
    """Return one pixel list per frame.

    One asset *per frame*, not per sheet: the device draws through the
    five-argument `drawImage`, which carries no crop rectangle, and the AOT
    calling convention cannot carry a nine-argument one anyway. Frames sit next
    to each other in the table, so animation is `ASSET_X + frame` — an integer
    add, and no crop arithmetic at the call site.
    """
    w, h, rows = read_png(os.path.join(SRC, png))
    if (w, h) != (frames * fw, fh):
        raise SystemExit('%s is %dx%d, expected %dx%d' % (png, w, h, frames * fw, fh))
    out = []
    for y in range(h):
        for x in range(w):
            r, g, b, a = rows[y][x]
            if a < 128:
                out.append(KEY)
            else:
                v = to565(r, g, b)
                if v == KEY:
                    raise SystemExit('%s has an opaque near-black pixel at %d,%d' % (png, x, y))
                out.append(v)
    per_frame = []
    for f in range(frames):
        px = []
        for y in range(fh):
            row = out[y * w + f * fw: y * w + (f + 1) * fw]
            px.extend(row)
        per_frame.append(px)
    return frames, fw, fh, per_frame


def main():
    os.makedirs(OUT, exist_ok=True)
    entries = []
    body = []
    index = 0
    for name, png, frames, fw, fh in SHEETS:
        n, fw, fh, per_frame = convert(name, png, frames, fw, fh)
        for px in per_frame:
            body.append('const uint16_t rasen_asset_%d[] = {' % index)
            for j in range(0, len(px), 12):
                body.append('    ' + ','.join('0x%04X' % v for v in px[j:j + 12]) + ',')
            body.append('};')
            entries.append('    { 1, %d, %d, %d, rasen_asset_%d },' % (fw, fh, len(px), index))
            index += 1

    with open(os.path.join(OUT, 'assets.c'), 'w') as f:
        f.write('/* Generated by assets/build-assets.py — do not edit. */\n')
        f.write('#include "assets.h"\n\n')
        f.write('\n'.join(body))
        f.write('\n\nconst rasen_asset_t rasen_assets[] = {\n')
        f.write('\n'.join(entries))
        f.write('\n};\n\nconst int rasen_asset_count = %d;\n' % index)

    with open(os.path.join(OUT, 'assets.h'), 'w') as f:
        f.write('''/* Generated by assets/build-assets.py — do not edit. */
#ifndef RASEN_ASSETS_H
#define RASEN_ASSETS_H

#include <stdint.h>

/**
 * One sprite sheet.
 *
 * `frames` frames of `fw` x `fh`, laid left to right, with no padding between
 * them. Pixels are logical RGB565, which is the canvas buffer's format.
 */
typedef struct {
    int32_t frames;
    int32_t fw;
    int32_t fh;
    int32_t count;
    const uint16_t *px;
} rasen_asset_t;

extern const rasen_asset_t rasen_assets[];
extern const int rasen_asset_count;

#endif
''')

    # The app side needs the same indices and frame sizes; generating them beats
    # a hand-kept list that drifts the moment a sheet is re-cut.
    with open(os.path.join(HERE, '..', 'asset-ids.ts'), 'w') as f:
        f.write('/* Generated by assets/build-assets.py — do not edit. */\n\n')
        base = 0
        for name, _, frames, fw, fh in SHEETS:
            up = name.upper()
            f.write('export const ASSET_%s = %d\n' % (up, base))
            base += frames
            f.write('export const %s_FRAMES = %d\n' % (up, frames))
            f.write('export const %s_W = %d\n' % (up, fw))
            f.write('export const %s_H = %d\n' % (up, fh))
            f.write('\n')
    print('wrote %d sheets (%d frames) to %s' % (len(SHEETS), index, OUT))


if __name__ == '__main__':
    main()
