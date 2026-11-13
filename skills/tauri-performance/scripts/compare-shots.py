"""Compares two raw Android screenshots (`adb exec-out screencap`) pixel by pixel.

Usage: compare-shots.py <a.raw> <b.raw> <top row> <bottom row>
"""
import struct
import sys


def load(path):
    data = open(path, 'rb').read()
    width, height, _fmt = struct.unpack('<III', data[:12])
    header = len(data) - width * height * 4

    return width, height, data[header:]


a_path, b_path, top, bottom = sys.argv[1], sys.argv[2], int(sys.argv[3]), int(sys.argv[4])
width, height, a = load(a_path)
_, _, b = load(b_path)
differing = 0
max_delta = 0
histogram = {}
rows_with_difference = set()

for y in range(top, min(bottom, height)):
    row = y * width * 4
    row_a = a[row:row + width * 4]
    row_b = b[row:row + width * 4]

    if row_a == row_b:
        continue
    for x in range(width):
        pa = row_a[x * 4:x * 4 + 3]
        pb = row_b[x * 4:x * 4 + 3]

        if pa != pb:
            delta = max(abs(pa[i] - pb[i]) for i in range(3))

            differing += 1
            max_delta = max(max_delta, delta)
            histogram[delta] = histogram.get(delta, 0) + 1
            rows_with_difference.add(y)

total = (min(bottom, height) - top) * width
print(f'{width}x{height}, rows {top}-{bottom}: {differing} of {total} pixels differ, largest channel difference {max_delta}')
print('differences by size:', sorted(histogram.items())[:12])
if rows_with_difference:
    print('rows with a difference:', min(rows_with_difference), 'to', max(rows_with_difference))
