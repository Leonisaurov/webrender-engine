"""Reject non-PNG, truncated or malformed theme evidence before upload."""
import struct, sys, zlib
from pathlib import Path

p = Path(sys.argv[1])
data = p.read_bytes()
assert data[:8] == b"\x89PNG\r\n\x1a\n", f"{p}: invalid PNG signature"
offset = 8
width = height = 0
seen_idat = seen_end = False
while offset + 12 <= len(data):
    n, = struct.unpack_from(">I", data, offset)
    kind = data[offset+4:offset+8]
    end = offset+12+n
    assert end <= len(data), f"{p}: truncated chunk"
    payload = data[offset+8:offset+8+n]
    expected, = struct.unpack_from(">I", data, offset+8+n)
    assert zlib.crc32(kind+payload)&0xffffffff == expected, f"{p}: invalid CRC"
    if offset == 8:
        assert kind == b"IHDR" and n == 13, f"{p}: missing IHDR"
        width, height = struct.unpack_from(">II", payload)
        assert 100 <= width <= 8192 and 100 <= height <= 8192, f"{p}: invalid screenshot dimensions"
    if kind == b"IDAT": seen_idat = True
    if kind == b"IEND":
        assert n == 0 and end == len(data), f"{p}: invalid IEND"
        seen_end = True
        break
    offset = end
assert seen_idat and seen_end, f"{p}: incomplete PNG"
print(f"VERIFIED_THEME_PNG {p.name} {width}x{height} {len(data)} bytes")
