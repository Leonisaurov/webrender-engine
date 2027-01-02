#!/usr/bin/env python3
"""Validate real adb PNG and locate a solid exact-color hit (stdlib only)."""
import struct
import sys
import zlib

raw = open(sys.argv[1], "rb").read()
assert raw[:8] == b"\x89PNG\r\n\x1a\n", "not a PNG"
pos, data, width, height, channels, ended = 8, [], 0, 0, 0, False
while pos + 12 <= len(raw):
    length = struct.unpack_from(">I", raw, pos)[0]
    assert pos + 12 + length <= len(raw)
    kind, chunk = raw[pos+4:pos+8], raw[pos+8:pos+8+length]
    crc = struct.unpack_from(">I", raw, pos+8+length)[0]
    assert zlib.crc32(kind + chunk) & 0xffffffff == crc, "PNG CRC"
    if kind == b"IHDR":
        width, height, depth, color, comp, filt, inter = struct.unpack(">IIBBBBB", chunk)
        assert 0 < width <= 4096 and 0 < height <= 4096 and depth == 8
        assert color in (2, 6) and comp == filt == inter == 0
        channels = 3 if color == 2 else 4
    elif kind == b"IDAT":
        data.append(chunk)
    elif kind == b"IEND":
        ended = True
        break
    pos += 12 + length
assert ended and channels and data
stride = width * channels
pixels = zlib.decompress(b"".join(data))
assert len(pixels) == height * (stride + 1)
if len(sys.argv) == 2:
    print(width, height)
    sys.exit(0)
rgb = bytes.fromhex(sys.argv[2])
assert len(rgb) == 3
rows, prev = [], bytearray(stride)
def paeth(a, b, c):
    p = a + b - c
    da, db, dc = abs(p - a), abs(p - b), abs(p - c)
    return a if da <= db and da <= dc else b if db <= dc else c
for y in range(height):
    offset = y * (stride + 1)
    mode = pixels[offset]
    row = bytearray(pixels[offset+1:offset+1+stride])
    assert 0 <= mode <= 4
    if mode:
        for i in range(stride):
            a = row[i-channels] if i >= channels else 0
            b = prev[i]
            c = prev[i-channels] if i >= channels else 0
            predicted = a if mode == 1 else b if mode == 2 else (a+b)//2 if mode == 3 else paeth(a,b,c)
            row[i] = (row[i] + predicted) & 255
    rows.append(row)
    prev = row
def matches(x, y):
    return rows[y][x*channels:x*channels+3] == rgb
# Center of 9x9 actual same-color patch, not a clipped edge; count visible pixels.
count = sum(matches(x,y) for y in range(height) for x in range(width))
assert count >= 300, f"only {count} visible exact-color pixels"
hits = []
for y in range(8, height-8, 3):
    for x in range(8, width-8, 3):
        if all(matches(x+dx,y+dy) for dx,dy in [(0,0),(-4,-4),(4,-4),(-4,4),(4,4),(-4,0),(4,0),(0,-4),(0,4)]):
            hits.append((x,y))
assert hits, "no interior exact-color patch"
x, y = min(hits, key=lambda p:(p[0]-width/2)**2+(p[1]-height/2)**2)
print(x, y, count)
