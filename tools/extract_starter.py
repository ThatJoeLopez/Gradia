#!/usr/bin/env python3
"""
Extract gradients from screenshots of a gradient-wheel grid (conic disks with a center hole and a grey rim).

For every screenshot it finds each disk (by its thin neutral-grey rim), samples the colored ring clockwise from
12 o'clock, and writes the samples with names/categories from a names file to an intermediate JSON. Then
`node tools/build_starter.js` simplifies the samples into stops and writes the .gradia-pack.

  python3 tools/extract_starter.py --images <dir with 1.jpg..> --names starter-gradients/names.json \
      --out starter-gradients/samples.json [--debug <dir>]

names.json: {"images": [{"file": "1.jpg", "groups": [["Category", ["Name", ...]], ...]}, ...],
             "credits": {"Category": "credit text"}, "overrides": {"Name": {...gradia fields...}}}
Disks are matched to names in reading order (rows top to bottom, left to right). The script stops with an error
when the number of disks found differs from the number of names, so a mismatch can never shift names.
"""
import argparse, json, math, os, sys
import numpy as np
from PIL import Image

ANGLES = 128


def ring_mask(a):
    mx, mn = a.max(axis=2), a.min(axis=2)
    return (mx - mn <= 16) & (mx >= 44) & (mx <= 100)


def score_map(mask, R, n=72):
    h, w = mask.shape
    acc = np.zeros((h, w), np.float32)
    pad = R + 3
    m = np.pad(mask, pad)
    for k in range(n):
        t = 2 * math.pi * k / n
        hit = np.zeros((h, w), bool)
        for r in (R - 1, R, R + 1):
            dx, dy = int(round(r * math.sin(t))), int(round(-r * math.cos(t)))
            hit |= m[pad + dy:pad + dy + h, pad + dx:pad + dx + w]
        acc += hit
    return acc / n


def peaks(s, thresh, R):
    found = []
    ys, xs = np.where(s >= thresh)
    order = np.argsort(-s[ys, xs])
    taken = np.zeros(s.shape, bool)
    for i in order:
        y, x = ys[i], xs[i]
        if taken[y, x]:
            continue
        found.append((float(s[y, x]), int(x), int(y)))
        y0, y1, x0, x1 = max(0, y - R), y + R, max(0, x - R), x + R
        taken[y0:y1, x0:x1] = True
    return found


def find_disks(a):
    mask = ring_mask(a)
    best = None
    for R in range(26, 52):
        s = score_map(mask, R, 48)
        p = [q for q in peaks(s, 0.8, R)]
        # a disk must be fully inside the image
        p = [q for q in p if R + 2 <= q[1] < a.shape[1] - R - 2 and R + 2 <= q[2] < a.shape[0] - R - 2]
        if best is None or len(p) > len(best[1]) or (len(p) == len(best[1]) and sum(q[0] for q in p) > sum(q[0] for q in best[1])):
            best = (R, p)
    R, p = best
    # refine centers to sub-pixel by maximizing the score at the best radius with more angles
    s = score_map(mask, R, 96)
    out = []
    for _, x, y in p:
        win = s[y - 2:y + 3, x - 2:x + 3]
        if win.size == 0:
            continue
        wy, wx = np.unravel_index(np.argmax(win), win.shape)
        out.append((int(x - 2 + wx), int(y - 2 + wy)))
    return R, out


def reading_order(centers, R):
    rows = []
    for c in sorted(centers, key=lambda c: c[1]):
        if rows and abs(rows[-1][0][1] - c[1]) < R * 0.6:
            rows[-1].append(c)
        else:
            rows.append([c])
    return [c for row in rows for c in sorted(row, key=lambda c: c[0])]


def bilinear(a, x, y):
    x0, y0 = int(math.floor(x)), int(math.floor(y))
    fx, fy = x - x0, y - y0
    p = a[y0:y0 + 2, x0:x0 + 2].astype(np.float64)
    top = p[0, 0] * (1 - fx) + p[0, 1] * fx
    bot = p[1, 0] * (1 - fx) + p[1, 1] * fx
    return top * (1 - fy) + bot * fy


def sample_disk(a, cx, cy, R):
    """Median color across the colored band for ANGLES directions, clockwise from 12 o'clock."""
    radii = [R * f for f in (0.42, 0.47, 0.52, 0.57, 0.62)]
    out, spread = [], 0.0
    for k in range(ANGLES):
        t = 2 * math.pi * (k + 0.5) / ANGLES
        vals = np.array([bilinear(a, cx + r * math.sin(t), cy - r * math.cos(t)) for r in radii])
        med = np.median(vals, axis=0)
        spread = max(spread, float(np.abs(vals - med).max()))
        out.append([round(float(v) / 255, 4) for v in med])
    # light smoothing along the circle (JPEG noise), but keep hard edges: median of 3
    sm = []
    for k in range(ANGLES):
        trio = np.array([out[(k - 1) % ANGLES], out[k], out[(k + 1) % ANGLES]]) if 0 < k < ANGLES - 1 else np.array([out[k]] * 3)
        sm.append([round(float(v), 4) for v in np.median(trio, axis=0)])
    return sm, spread


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--images', required=True)
    ap.add_argument('--names', required=True)
    ap.add_argument('--out', required=True)
    ap.add_argument('--debug')
    args = ap.parse_args()
    spec = json.load(open(args.names, encoding='utf8'))
    result, problems = [], []
    for img in spec['images']:
        path = os.path.join(args.images, img['file'])
        a = np.asarray(Image.open(path).convert('RGB')).astype(np.int16)
        R, centers = find_disks(a)
        centers = reading_order(centers, R)
        names = [(cat, n) for cat, ns in img['groups'] for n in ns]
        print('%s: rim radius %d px, %d disks, %d names' % (img['file'], R, len(centers), len(names)))
        if len(centers) != len(names):
            problems.append('%s: found %d disks but %d names' % (img['file'], len(centers), len(names)))
        if args.debug:
            from PIL import ImageDraw
            im = Image.open(path).convert('RGB'); d = ImageDraw.Draw(im)
            for i, (x, y) in enumerate(centers):
                d.ellipse((x - R, y - R, x + R, y + R), outline=(255, 0, 255))
                d.text((x - R, y - R), str(i), fill=(255, 255, 255))
            os.makedirs(args.debug, exist_ok=True)
            im.save(os.path.join(args.debug, 'detect-' + img['file'].replace('.jpg', '.png')))
        for (cat, name), (x, y) in zip(names, centers):
            samples, spread = sample_disk(a, x, y, R)
            result.append({'name': name, 'category': cat, 'samples': samples, 'image': img['file'], 'center': [x, y], 'radialSpread': round(spread / 255, 3)})
    if problems:
        print('\n'.join(problems), file=sys.stderr)
        sys.exit(1)
    json.dump({'gradients': result, 'credits': spec.get('credits', {}), 'overrides': spec.get('overrides', {}), 'categoryOrder': spec.get('categoryOrder')},
              open(args.out, 'w', encoding='utf8'))
    print('wrote %d gradients to %s' % (len(result), args.out))


if __name__ == '__main__':
    main()
