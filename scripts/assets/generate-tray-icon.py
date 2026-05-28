#!/usr/bin/env python3
import os
import struct
import zlib

SIZE = 64
SCALE = 4
CANVAS = SIZE * SCALE


def alpha_at_rounded_rect(x, y, left, top, right, bottom, radius):
    if x < left or x > right or y < top or y > bottom:
        return 0
    cx = min(max(x, left + radius), right - radius)
    cy = min(max(y, top + radius), bottom - radius)
    dx = x - cx
    dy = y - cy
    return 255 if dx * dx + dy * dy <= radius * radius else 0


def alpha_at_circle(x, y, cx, cy, radius):
    dx = x - cx
    dy = y - cy
    return 255 if dx * dx + dy * dy <= radius * radius else 0


def mask_at(x, y):
    shapes = (
        alpha_at_circle(x, y, 18, 17, 5),
        alpha_at_rounded_rect(x, y, 29, 14, 50, 19, 2.5),
        alpha_at_rounded_rect(x, y, 14, 30, 51, 35, 2.5),
        alpha_at_rounded_rect(x, y, 14, 45, 43, 50, 2.5),
    )
    return max(shapes)


def png_chunk(name, data):
    chunk = name + data
    return (
        struct.pack(">I", len(data))
        + chunk
        + struct.pack(">I", zlib.crc32(chunk) & 0xFFFFFFFF)
    )


def render():
    rows = []
    for y in range(SIZE):
        row = bytearray([0])
        for x in range(SIZE):
            alpha = 0
            for sy in range(SCALE):
                for sx in range(SCALE):
                    sample_x = x + (sx + 0.5) / SCALE
                    sample_y = y + (sy + 0.5) / SCALE
                    alpha += mask_at(sample_x, sample_y)
            alpha = round(alpha / (SCALE * SCALE))
            row.extend((0, 0, 0, alpha))
        rows.append(bytes(row))
    raw = b"".join(rows)
    return (
        b"\x89PNG\r\n\x1a\n"
        + png_chunk(b"IHDR", struct.pack(">IIBBBBB", SIZE, SIZE, 8, 6, 0, 0, 0))
        + png_chunk(b"IDAT", zlib.compress(raw, 9))
        + png_chunk(b"IEND", b"")
    )


if __name__ == "__main__":
    root = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
    output_path = os.path.join(root, "assets", "tray-icon.png")
    os.makedirs(os.path.dirname(output_path), exist_ok=True)
    with open(output_path, "wb") as handle:
        handle.write(render())
