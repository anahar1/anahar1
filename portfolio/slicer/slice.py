"""A small slicer. Turns the shapes in shapes.py into toolpaths that the page
draws bead by bead, the way a printer would lay them down.

    pip install -r requirements.txt
    python slice.py            # everything, including slicer/models/*.stl
    python slice.py apple case # only these

For every layer it writes the outer walls, a sparse infill (seen only while the
layer is still open) and a solid hatch wherever the layer has nothing on top.

One .bin per print, little-endian int16, one record per path:
    n, layer, colour, kind, x0, y0, x1, y1, ...
kind is 0 for a closed wall, 1 for an open line. Coordinates are 1/100 of a
bead width. Everything else the page needs goes into prints.json.
"""

import json
import math
import sys
from multiprocessing import Pool
from pathlib import Path

import numpy as np
from shapely import affinity, make_valid
from shapely.geometry import LineString, MultiPolygon, Polygon
from shapely.ops import unary_union

import shapes

OUT = Path(__file__).parent.parent / "public" / "assets" / "prints"


def polygons(geom, min_area=0.0):
    if geom.is_empty:
        return []
    if isinstance(geom, Polygon):
        geoms = [geom]
    else:
        geoms = [g for g in getattr(geom, "geoms", []) if isinstance(g, (Polygon, MultiPolygon))]
        geoms = [p for g in geoms for p in (g.geoms if isinstance(g, MultiPolygon) else [g])]
    return [p for p in geoms if p.area > min_area]


def hatch(region, spacing, angle):
    """Back-and-forth lines across a region, joined at the ends when close."""
    paths = []
    for poly in polygons(region, spacing * spacing * 0.6):
        origin = (0, 0)
        turned = affinity.rotate(poly, -angle, origin=origin)
        x0, y0, x1, y1 = turned.bounds
        current, flip = None, False
        first = math.ceil(y0 / spacing)
        for row in range(first, math.floor(y1 / spacing) + 1):
            y = row * spacing
            cut = turned.intersection(LineString([(x0 - 1, y), (x1 + 1, y)]))
            segs = [s for s in getattr(cut, "geoms", [cut]) if s.geom_type == "LineString" and s.length > spacing * 0.4]
            segs = sorted([sorted(s.coords)[0], sorted(s.coords)[-1]] for s in segs)
            if flip:
                segs = [s[::-1] for s in segs[::-1]]
            flip = not flip
            for s in segs:
                if current and math.dist(current[-1], s[0]) < spacing * 2.2:
                    current += s
                else:
                    if current:
                        paths.append(current)
                    current = list(s)
        if current:
            paths.append(current)
    turn = math.radians(angle)
    c, s = math.cos(turn), math.sin(turn)
    return [[(x * c - y * s, x * s + y * c) for x, y in p] for p in paths]


def ring_from(coords, near):
    """Start a closed wall at the corner nearest the last seam."""
    pts = list(coords)[:-1]
    i = min(range(len(pts)), key=lambda k: math.dist(pts[k], near))
    return pts[i:] + pts[:i]


def slice_shape(name, spec):
    lh, lw = spec["layer"], spec["bead"]
    count = round(spec["height"] / lh)
    colours = [c for c, _ in spec["bodies"]]
    stack = []
    for i in range(count):
        z = (i + 0.5) * lh
        taken, row = None, []
        # earlier bodies win where two overlap
        for colour, at in spec["bodies"]:
            g = at(z)
            if g is None or g.is_empty:
                row.append(None)
                continue
            if colour == spec.get("filler"):
                # whatever gaps are left, however thin
                row.append(g.difference(taken) if taken is not None else g)
                continue
            # drop whatever is thinner than a bead, so that it neither prints
            # nor cuts a hole in the part behind it
            g = make_valid(g).buffer(-lw * 0.5).buffer(lw * 0.5)
            if g.is_empty:
                row.append(None)
                continue
            if taken is not None:
                g = g.difference(taken)
            taken = g if taken is None else taken.union(g)
            row.append(None if g.is_empty else g)
        stack.append((row, taken))
    data, paths, points = [], 0, 0
    seam = (0, -1e6)

    def emit(layer, colour, kind, pts):
        nonlocal paths, points
        q = np.round(np.array(pts) / lw * 100).astype(int)
        keep = [0] + [k for k in range(1, len(q)) if (q[k] != q[k - 1]).any()]
        q = q[keep]
        if len(q) < (3 if kind == 0 else 2):
            return
        data.extend([len(q), layer, colour, kind])
        data.extend(q.ravel().tolist())
        paths += 1
        points += len(q)

    for i, (row, _) in enumerate(stack):
        above = stack[i + 1][1] if i + 1 < count else None
        for colour, g in enumerate(row):
            if g is None:
                continue
            for poly in polygons(g, lw * lw * (0.12 if spec["bodies"][colour][0] == spec.get("filler") else 0.5)):
                inset = poly.buffer(-lw / 2, join_style="round")
                if inset.is_empty:
                    inset = next((i for i in (poly.buffer(-lw * k) for k in (0.3, 0.15, 0.05)) if not i.is_empty), inset)
                for p in polygons(inset) or []:
                    p = p.simplify(lw * spec.get("tolerance", 0.06))
                    if p.is_empty or p.geom_type != "Polygon":
                        continue
                    for ring in [p.exterior, *p.interiors]:
                        if ring.length < lw * 2:
                            continue
                        pts = ring_from(ring.coords, seam)
                        emit(i, colour, 0, pts)
                inner = poly.buffer(-lw)
                if inner.is_empty:
                    continue
                angle = 45 if i % 2 else -45
                bare = inner if above is None or i == 0 else inner.difference(above.buffer(-lw * 0.6))
                bare = unary_union([b.buffer(0) for b in polygons(bare, lw * lw)]) if not bare.is_empty else bare
                for line in hatch(bare, lw, 45 if above is None or i else angle):
                    emit(i, colour, 1, line)
                gap = spec.get("infill", 9)
                if gap and i:
                    rest = inner.difference(bare) if not bare.is_empty else inner
                    for line in hatch(rest, lw * gap, angle):
                        emit(i, colour, 1, line)
    arr = np.array(data)
    assert np.abs(arr).max() < 32767, name
    (OUT / f"{name}.bin").write_bytes(arr.astype("<i2").tobytes())
    print(f"{name:8} {count:3} layers {paths:6} paths {points:7} points {arr.size * 2 / 1024:7.0f} KB")
    return {"layers": count, "ratio": round(lh / lw, 4), "colours": colours}


def slice_font():
    """Letters for the name and for whatever a visitor types."""
    glyphs, lw, layers = {}, shapes.FONT["bead"], shapes.FONT["layers"]
    r = lambda pts: [int(v) for v in np.round(np.array(pts) / lw * 100).ravel()]
    for ch, (geom, advance) in shapes.letters().items():
        walls, inner = [], []
        for p in polygons(geom):
            for d in (0.5, 1.5):
                for q in polygons(p.buffer(-lw * d)):
                    q = q.simplify(lw * 0.05)
                    walls += [r(list(x.coords)[:-1]) for x in [q.exterior, *q.interiors]]
            inner.append(p.buffer(-lw * 2))
        inner = unary_union(inner) if inner else None
        fill = lambda gap, a: [r(p) for p in hatch(inner, lw * gap, a)] if inner is not None else []
        glyphs[ch] = {
            "a": round(advance / lw * 100),
            "w": walls,
            "s": fill(1, 45),
            "i": [fill(6, 45), fill(6, -45)],
        }
    path = OUT / "letters.json"
    path.write_text(json.dumps({"layers": layers, "ratio": shapes.FONT["ratio"], "cap": round(shapes.FONT["cap"] / lw * 100), "glyphs": glyphs}, separators=(",", ":")))
    print(f"letters  {len(glyphs)} glyphs {path.stat().st_size / 1024:.0f} KB")


def prints():
    here = Path(__file__).parent
    found = dict(shapes.PRINTS)
    # these two are sliced from design files that are not in the repository
    for name, file in {"case": "poker-case.json", "glasses": "glasses-front.stl"}.items():
        if not (here / "meshes" / file).exists():
            found.pop(name)
    builds = json.loads((here.parent / "content" / "builds.json").read_text())["builds"]
    options = {b["print"]: b for b in builds if b.get("print")}
    for f in sorted((here / "models").glob("*.*")):
        if f.suffix.lower() not in (".stl", ".obj", ".3mf") or f.stem[-2:-1] == "-" and f.stem[-1] in "23456789":
            continue
        name = f.stem.removesuffix("-1")
        found[name] = lambda f=f, name=name: shapes.model(f, options.get(name, {}))
    return found


def run(name):
    return name, slice_font() if name == "letters" else slice_shape(name, prints()[name]())


if __name__ == "__main__":
    OUT.mkdir(parents=True, exist_ok=True)
    index = OUT / "prints.json"
    meta = json.loads(index.read_text()) if index.exists() else {}
    names = sys.argv[1:] or [*prints(), "letters"]
    with Pool() as pool:
        for name, result in pool.imap_unordered(run, names):
            if result:
                meta[name] = result
    index.write_text(json.dumps(dict(sorted(meta.items())), indent=1) + "\n")
