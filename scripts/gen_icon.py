#!/usr/bin/env python3
"""Generate a 512x512 source icon PNG using only the Python standard library.

Used by CI (and optional local builds) to produce the input for
`tauri icon`, which then emits all platform icon sizes into
src-tauri/icons/. No Pillow / ImageMagick dependency required.
"""
import struct
import sys
import zlib


def _chunk(kind: bytes, data: bytes) -> bytes:
    return (
        struct.pack(">I", len(data))
        + kind
        + data
        + struct.pack(">I", zlib.crc32(kind + data) & 0xFFFFFFFF)
    )


def make_png(path: str, size: int = 512, top=(99, 102, 241), bottom=(49, 46, 129)) -> None:
    raw = bytearray()
    for y in range(size):
        raw.append(0)  # filter: None
        t = y / max(size - 1, 1)
        r = int(top[0] * (1 - t) + bottom[0] * t)
        g = int(top[1] * (1 - t) + bottom[1] * t)
        b = int(top[2] * (1 - t) + bottom[2] * t)
        raw += bytes((r, g, b)) * size
    sig = b"\x89PNG\r\n\x1a\n"
    ihdr = struct.pack(">IIBBBBB", size, size, 8, 2, 0, 0, 0)
    idat = zlib.compress(bytes(raw), 9)
    with open(path, "wb") as f:
        f.write(sig + _chunk(b"IHDR", ihdr) + _chunk(b"IDAT", idat) + _chunk(b"IEND", b""))


if __name__ == "__main__":
    out = sys.argv[1] if len(sys.argv) > 1 else "icon.png"
    make_png(out)
    print(f"wrote {out}")
