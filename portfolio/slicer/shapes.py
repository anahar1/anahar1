"""The things that get printed. Each shape is a height, a layer height, a bead
width and a list of (colour, outline at height z) bodies. Units are loose
millimetres; the page scales every print to fit its stage."""

import json
import math
from pathlib import Path

import numpy as np
import trimesh
from fontTools.misc.transform import Transform
from fontTools.pens.recordingPen import DecomposingRecordingPen
from fontTools.ttLib import TTFont
from fontTools.varLib.instancer import instantiateVariableFont
from shapely import affinity
from shapely.geometry import LineString, MultiLineString, Point, Polygon, box
from shapely.ops import polygonize, unary_union

HERE = Path(__file__).parent
TAU = math.tau


def polar(r, n=180):
    a = np.linspace(0, TAU, n, endpoint=False)
    rr = np.array([r(t) for t in a])
    return Polygon(np.c_[rr * np.cos(a), rr * np.sin(a)]).buffer(0)


def rounded(w, d, r):
    return box(-w / 2 + r, -d / 2 + r, w / 2 - r, d / 2 - r).buffer(r)


# --- ActualFood: an apple ----------------------------------------------------


def apple():
    H = 78

    # outline of half an apple, from the calyx round to the stem dimple
    def profile(t):
        a = math.pi * t
        r = 45 * math.sin(a) ** 0.78 * (1 + 0.10 * -math.cos(a))
        z = 39 - 41 * math.cos(a) * (1 - 0.06 * math.cos(a))
        dip = max(0, 1 - r / 25) ** 1.6
        z += dip * (9 if t < 0.5 else -17)
        return r, z

    pts = [profile(t) for t in np.linspace(0, 1, 600)]
    base = min(z for _, z in pts)

    def flesh(z):
        z = z + base
        out = [r for r, zz in pts if zz >= z]
        # crossings of the profile with this height
        rs = sorted((pts[i][0] + pts[i + 1][0]) / 2 for i in range(len(pts) - 1) if (pts[i][1] - z) * (pts[i + 1][1] - z) <= 0)
        if not out or not rs:
            return None
        low = 1 - min(1, z / 45)
        top = max(0, (z - 48) / 30)
        lobes = lambda a: 1 + (0.05 * low + 0.018 * top) * math.cos(5 * a + 0.4) + 0.012 * math.cos(2 * a)
        g = polar(lambda a: rs[-1] * lobes(a))
        if len(rs) > 1 and rs[0] < rs[-1] - 1:
            g = g.difference(polar(lambda a: rs[0]))
        return g

    def stem(z):
        t = (z - 58) / 36
        if not 0 <= t <= 1:
            return None
        return Point(1 + 9 * t * t, 3 * t * t).buffer(2.5 + 1.3 * t**6)

    def leaf(z):
        t = (z - 73) / 19
        if not 0 <= t <= 1:
            return None
        width = 10.5 * math.sin(math.pi * min(1, 0.12 + 0.88 * t)) ** 0.8
        x = -4 - 31 * t
        return affinity.scale(Point(x, 4 + 5 * t).buffer(1), 4.6, max(0.8, width))

    return {"height": 95, "layer": 1.3, "bead": 2.1, "bodies": [("#5b3a21", stem), ("#2f8f3e", leaf), ("#d7261e", flesh)]}


# --- Creamica: salted caramel and pistachio in a waffle cone -----------------


def cone():
    tip, rim = 6, 78

    def stand(z):
        if z > 26:
            return None
        ring = Point(0, 0).buffer(30 - 10 * min(1, z / 10) ** 0.6 if z < 10 else 20 - (z - 10) * 0.12)
        hole = max(0, 4 + (z - tip) * 0.33) if z > tip else 0
        return ring.difference(Point(0, 0).buffer(hole)) if hole else ring

    def waffle(z):
        if not tip - 3 <= z <= rim + 5:
            return None
        r = 3.2 + max(0, z - tip) * 0.33
        if z > rim:
            r += 2.6
        def edge(a):
            u = a * 9 / TAU
            v = z / 13
            ridge = max(math.cos(math.pi * 2 * (u + v)), math.cos(math.pi * 2 * (u - v)))
            return r + (0 if z > rim else 1.5 * max(0, ridge) ** 5)
        return polar(edge, 260)

    def scoop(cx, cy, cz, R, seed, skirt):
        rng = np.random.default_rng(seed)
        waves = [(k, rng.uniform(0, TAU), rng.uniform(-0.25, 0.25), rng.uniform(0.25, 1) / k**0.9) for k in range(2, 12)]
        def at(z):
            h = (z - cz) / R
            if not -0.62 <= h <= 1:
                return None
            ball = math.sqrt(max(0, 1 - h * h)) * R
            lip = skirt * math.exp(-(((h + 0.48) / 0.12) ** 2))
            def edge(a):
                n = sum(w * math.cos(k * a + p + d * z) for k, p, d, w in waves)
                return max(0.4, ball * (1 + 0.012 * n) + lip * (1 + 0.42 * n))
            return affinity.translate(polar(edge, 220), cx, cy)
        return at

    return {
        "height": 164, "layer": 1.75, "bead": 2.8,
        "bodies": [
            ("#d9a05b", waffle),
            ("#c9793a", scoop(0, 0, 97, 31, 3, 4.4)),
            ("#a9b665", scoop(2, 1, 137, 27, 8, 4.2)),
            ("#f1e4c8", stand),
        ],
    }


# --- Sentinel: a bullet camera on a desk stand --------------------------------


def camera():
    def solid(mesh):
        return lambda z: section(mesh, z)

    tilt = trimesh.transformations.rotation_matrix(math.radians(14), [0, 1, 0])
    place = trimesh.transformations.translation_matrix([4, 0, 72])

    def tube(r, length, x, n=72):
        m = trimesh.creation.cylinder(radius=r, height=length, sections=n)
        m.apply_transform(trimesh.transformations.rotation_matrix(math.pi / 2, [0, 1, 0]))
        m.apply_translation([x, 0, 0])
        return m

    def put(m):
        m.apply_transform(place @ tilt)
        return m

    barrel = put(tube(19, 84, 0))
    shell = trimesh.creation.annulus(r_min=19, r_max=23, height=98, sections=96)
    shell.apply_transform(trimesh.transformations.rotation_matrix(math.pi / 2, [0, 1, 0]))
    shell.apply_translation([6, 0, 0])
    shell = put(shell)
    glass = put(tube(17.5, 3, 43))
    iris = put(tube(8.5, 5, 44))
    led = put(trimesh.creation.icosphere(radius=2.6, subdivisions=3).apply_translation([46, 11, 6]))

    def hood(z):
        # only the upper part of the sleeve: a sun shield
        g = section(shell, z)
        cut = place @ tilt @ np.array([0, 0, 2, 1])
        return g if g is not None and z > cut[2] - 8 else None

    def stand(z):
        if z < 7:
            return rounded(74, 58, 16)
        if z < 10:
            return rounded(74 - (z - 7) * 3, 58 - (z - 7) * 3, 15)
        if z < 62:
            k = (z - 10) / 52
            return affinity.translate(rounded(17 + 8 * (1 - k) ** 4, 13 + 8 * (1 - k) ** 4, 5), -4, 0)
        return None

    return {
        "height": 108, "layer": 1.4, "bead": 2.25,
        "bodies": [
            ("#ff3b30", solid(led)), ("#3d6fe0", solid(iris)), ("#11151d", solid(glass)),
            ("#e6eaf2", hood), ("#c3cbd9", solid(barrel)), ("#8f9bb0", stand),
        ],
    }


# --- Thesis: a small-world network of people --------------------------------------


def crowd():
    """People in a ring who mostly know their neighbours, plus a few long links.
    Some comply, some hold back, some speak up and stand taller for it."""
    rng = np.random.default_rng(11)
    COMPLY, HOLD, DEFY = 0, 1, 2
    people = []
    for ring, (n, r) in enumerate([(1, 0), (7, 25), (14, 47)]):
        for i in range(n):
            a = TAU * (i + 0.5 * ring) / n + rng.uniform(-0.05, 0.05)
            people.append((r * math.cos(a), r * math.sin(a), ring))
    mood = [DEFY, HOLD, COMPLY, DEFY, COMPLY, HOLD, COMPLY, DEFY] + [COMPLY, COMPLY, HOLD, COMPLY, DEFY, COMPLY, HOLD, HOLD, COMPLY, COMPLY, DEFY, COMPLY, HOLD, COMPLY]
    links = [(1 + i, 1 + (i + 1) % 7) for i in range(7)] + [(8 + i, 8 + (i + 1) % 14) for i in range(14)]
    links += [(0, 3), (0, 7), (0, 1), (1, 8), (2, 11), (3, 12), (4, 16), (5, 18), (6, 20), (7, 21), (12, 18), (10, 3)]
    spot = lambda i: people[i][:2]
    P = 5

    def plate(z):
        return Point(0, 0).buffer(59 - max(0, z - P + 1.4), quad_segs=40) if z < P else None

    def wires(z):
        if not P <= z < P + 2:
            return None
        return unary_union([LineString([spot(a), spot(b)]).buffer(1.25) for a, b in links])

    size = {COMPLY: 0.78, HOLD: 1.0, DEFY: 1.42}

    def folk(kind):
        k = size[kind]

        def at(z):
            h = (z - P) / k
            if not 0 <= h < 24:
                return None
            # a game pawn: foot, waist, collar, head
            if h < 2.2:
                r = 6
            elif h < 14:
                r = 5.3 - 2.9 * ((h - 2.2) / 11.8) ** 0.55
            elif h < 15.4:
                r = 3.9
            else:
                r = math.sqrt(max(0, 1 - ((h - 19.2) / 4.8) ** 2)) * 4.8
            if r < 0.3:
                return None
            return unary_union([Point(*spot(i)).buffer(r * min(k, 1.12)) for i, m in enumerate(mood) if m == kind])

        return at

    return {
        "height": 40, "layer": 1.1, "bead": 1.8, "infill": 14,
        "bodies": [("#ff8f6b", folk(DEFY)), ("#e8c84a", folk(HOLD)), ("#7fc4cf", folk(COMPLY)), ("#f3f7f5", wires), ("#2b7f8c", plate)],
    }


# --- Workshop: the poker case, sliced from its own design file ----------------


def section(mesh, z, mend=0):
    s = trimesh.intersections.mesh_plane(mesh, [0, 0, 1], [0, 0, z + 1e-4])
    if len(s) == 0:
        return None
    lines = np.round(s[:, :, :2], 3)
    lines = [l for l in lines if (l[0] != l[1]).any()]
    if not lines:
        return None
    # `mend` thickens the cut lines: it closes the gaps in a coarse mesh
    out = MultiLineString(lines).buffer(mend, quad_segs=2) if mend else None
    for p in polygonize(lines):
        ring = Polygon(p.exterior)
        if mend:
            out = out.union(ring)
        else:  # an outline inside another is a hole
            out = ring if out is None else out.symmetric_difference(ring)
    return out


def case():
    # the mesh is exported from the design and is not kept in this repository
    groups = json.loads((HERE / "meshes" / "poker-case.json").read_text())
    parts = []
    for g in groups:
        pts = np.cumsum(np.array(g["points"]).reshape(-1, 3), 0).astype(float)
        idx = np.cumsum(np.array(g["corners"]))
        if idx.min() < 0 or idx.max() >= len(pts):
            idx = np.array(g["corners"])
        for c in g["copies"]:
            m = np.array(c["matrix"], float).reshape(4, 4, order="F")
            v = (pts @ m[:3, :3].T + m[:3, 3]) / 28
            parts.append(("#%06x" % c["color"], trimesh.Trimesh(v, idx.reshape(-1, 3), process=True)))
    lo = np.min([m.bounds[0] for _, m in parts], 0)
    hi = np.max([m.bounds[1] for _, m in parts], 0)
    mid = (lo + hi) / 2
    for _, m in parts:
        m.apply_translation([-mid[0], -mid[1], -lo[2]])
    # small parts first, so that their colour wins over the box around them
    parts.sort(key=lambda p: np.prod(p[1].extents))
    cut = lambda m: lambda z: section(m, z, 1.5)

    def backing(z):
        # dark plastic behind the gaps that small lettering leaves
        cuts = [g for g in (section(m, z, 1.5) for _, m in parts) if g is not None]
        return unary_union(cuts).buffer(3).buffer(-3.2) if cuts else None

    return {"height": hi[2] - lo[2], "layer": 2, "bead": 2.6, "infill": 0, "tolerance": 0.22, "filler": "#33363d", "bodies": [(c, cut(m)) for c, m in parts] + [("#33363d", backing)]}



# --- On the bench: display glasses ---------------------------------------------


def glasses():
    """A concept shape, not a drawing of the real thing."""
    extrude = trimesh.creation.extrude_polygon

    def wall(poly, depth, y=0):
        # an outline in the x-z plane, given a thickness along y
        m = extrude(poly, depth)
        m.apply_transform(trimesh.transformations.rotation_matrix(math.pi / 2, [1, 0, 0]))
        m.apply_translation([0, y + depth, 0])
        return m

    def lens(side, grow):
        shape = Polygon([(-23, 38), (-25, 22), (-19, 6), (-8, 1), (9, 1), (19, 7), (24, 22), (24, 38)]).buffer(4).buffer(grow)
        return affinity.translate(affinity.scale(shape, side, 1, origin=(0, 0)), 34 * side, 3)

    rims = unary_union([lens(1, 4.6), lens(-1, 4.6), box(-14, 27, 14, 35).buffer(2)])
    top = unary_union([rims, box(-68, 33, -58, 44).buffer(2), box(58, 33, 68, 44).buffer(2)])
    front = top.difference(unary_union([lens(1, 0), lens(-1, 0)]))

    def temple(side):
        # seen from the side: straight back, then a bend behind the ear
        arm = unary_union([box(0, 34, 96, 43), Polygon([(90, 34), (96, 43), (108, 40), (122, 14), (114, 9), (102, 30)])]).buffer(1.5)
        m = extrude(arm, 5)
        m.apply_transform(np.array([[0, 0, 1, 0], [1, 0, 0, 0], [0, 1, 0, 0], [0, 0, 0, 1]], float))
        m.apply_translation([66 if side > 0 else -71, 0, 0])
        return m

    def block(w, d, h, x, y, z, r=2.5):
        m = extrude(rounded(w, d, r), h)
        m.apply_translation([x, y, z])
        return m

    parts = [
        ("#ff5a36", block(6, 3, 4, 70, -4.6, 45, 1)),
        ("#7df3ff", wall(affinity.translate(rounded(17, 11, 2), 44, 32), 2.2, -4.2)),
        ("#2b2f3a", block(13, 62, 18, 74, 30, 31, 4)),
        ("#2b2f3a", block(30, 5, 6, 56, -3.4, 39.5, 2)),
        ("#1b1d24", wall(front, 6)),
        ("#1b1d24", temple(1)),
        ("#1b1d24", temple(-1)),
        ("#9fd8ea", wall(lens(1, 1), 2, 2)),
        ("#9fd8ea", wall(lens(-1, 1), 2, 2)),
    ]
    for _, m in parts:
        m.apply_translation([0, -48, 0.6])
    return {"height": 52, "layer": 1.15, "bead": 1.9, "infill": 0, "bodies": [(c, (lambda m: lambda z: section(m, z))(m)) for c, m in parts]}


# --- Hex & Harbour: three tiles, with the port boat from the design files --------


def harbour():
    F = 79  # a tile, flat to flat, as in game_tile
    R = F / math.sqrt(3)
    hexa = lambda k=1: Polygon([(R * k * math.cos(TAU * (i + 0.5) / 6), R * k * math.sin(TAU * (i + 0.5) / 6)) for i in range(6)])
    spots = [(-F / 2, -R / 2), (F / 2, -R / 2), (0, R)]
    put = lambda g, i, dx=0, dy=0: affinity.translate(g, spots[i][0] + dx, spots[i][1] + dy)
    T = 7
    gap = 0.975

    def tile(i):
        def at(z):
            if z >= T:
                return None
            return put(hexa(gap - (0.03 if z > T - 1.6 else 0)), i)
        return at

    def waves(z):
        if not T <= z < T + 1.7:
            return None
        g = []
        for x, y, w in [(-20, 24, 17), (12, 27, 14), (-24, -19, 15), (15, -26, 17), (26, 2, 9)]:
            xs = np.linspace(-w / 2, w / 2, 30)
            g.append(LineString([(x + a, y + 1.6 * math.sin(a * 0.9)) for a in xs]).buffer(1.5))
        return put(unary_union(g).intersection(hexa(0.9)), 0)

    # port boat: hull and sail outlines from the part file, drawn 2.3 times up
    K = 2.3
    hull = Polygon([(-9.4, -0.9), (-6.8, -3), (6.8, -3), (10.9, 0), (6.8, 3), (-6.8, 3), (-9.4, 0.9)])
    deck = Polygon([(-7.4, -0.6), (-6, -1.9), (6.2, -1.9), (8.6, 0), (6.2, 1.9), (-6, 1.9), (-7.4, 0.6)])
    sail = Polygon([(-7, 5), (-6.2, 9), (-4.8, 13.2), (4.4, 12.4), (6.4, 8.6), (6.6, 4.6), (5.6, 2), (-6.6, 2)])
    mark = Polygon([(0.5, 6.3), (2.8, 6.3), (-0.2, 11.5), (-3.2, 6.3), (-0.9, 6.3), (-0.9, 4.7), (0.5, 4.7)])
    grown = lambda g: affinity.rotate(affinity.scale(g, K, K, origin=(0, 0)), 24, origin=(0, 0))

    def boat(z):
        h = (z - T) / K
        if not 0 <= h < 3.6:
            return None
        g = hull.difference(deck) if h > 2.8 else hull
        return put(grown(g), 0)

    def cloth(z):
        h = (z - T) / K
        if not 2.8 <= h < 13.2:
            return None
        cut = sail.difference(mark).intersection(LineString([(-20, h), (20, h)]))
        rows = [box(l.bounds[0], -0.9, l.bounds[2], 0.9) for l in getattr(cut, "geoms", [cut]) if l.length > 0]
        return put(grown(unary_union(rows)), 0) if rows else None

    trees = [(-17, 16, 1.0), (4, 24, 0.85), (20, 12, 1.05), (-22, -8, 0.85), (0, 2, 1.25), (22, -13, 0.9), (-6, -23, 1.0), (10, -24, 0.75)]

    def trunks(z):
        if not T <= z < T + 5:
            return None
        return put(unary_union([Point(x, y).buffer(2.2) for x, y, _ in trees]), 1)

    def pines(z):
        g = []
        for x, y, k in trees:
            h = (z - T - 4) / (27 * k)
            if 0 <= h < 1:
                tier = (h * 3) % 1
                r = 9.2 * k * (1 - h) ** 0.75 * (1.08 - 0.42 * tier)
                if r > 0.7:
                    g.append(Point(x, y).buffer(r))
        return put(unary_union(g), 1) if g else None

    def furrows(z):
        if not T <= z < T + 4.5:
            return None
        k = 1 - 0.5 * max(0, (z - T) / 4.5)
        rows = unary_union([box(-60, y - 2.4 * k, 60, y + 2.4 * k) for y in range(-36, 40, 9)])
        plot = hexa(0.84).difference(rounded(37, 31, 4))
        return put(affinity.rotate(rows, 30, origin=(0, 0)).intersection(plot), 2)

    def house(z):
        if not T <= z < T + 12:
            return None
        g = box(-11, -8, 11, 8)
        if z < T + 8:
            g = g.difference(box(-2.6, -9, 2.6, -5))
        return put(g, 2)

    def roof(z):
        h = (z - T - 12) / 11
        if not 0 <= h < 1:
            return None
        chimney = box(5, 1.5, 9, 5.5)
        g = box(-13, -10 * (1 - h) - 0.6, 13, 10 * (1 - h) + 0.6)
        return put(g.union(chimney), 2)

    bodies = [
        ("#fff4dd", cloth), ("#a8683a", boat), ("#eaf7ff", waves), ("#1e78c2", tile(0)),
        ("#7a4a2a", trunks), ("#1f7a46", pines), ("#7cb850", tile(1)),
        ("#d2402c", roof), ("#fff4dd", house), ("#e0a526", furrows), ("#f2c24b", tile(2)),
    ]
    return {"height": 39, "layer": 1.1, "bead": 1.9, "infill": 14, "bodies": bodies}


# --- Made by hand: six small ones for the older projects ---------------------------


def between(lo, hi, shape):
    """A straight-sided part from one height to another."""
    return lambda z: (shape(z) if callable(shape) else shape) if lo <= z < hi else None


def move(shape, x=0, y=0, turn=0):
    return affinity.translate(affinity.rotate(shape, turn, origin=(0, 0)), x, y)


def small(height, bodies, layer=1.5):
    return {"height": height, "layer": layer, "bead": layer * 1.65, "infill": 0, "bodies": bodies}


def briefcase():
    body = lambda z: rounded(82 - 0.6 * max(0, z - 44), 27 - 0.9 * max(0, z - 44), 7)
    seam = lambda z: body(z).buffer(1.1)
    grip = lambda z: unary_union([box(-15, -4, -9, 4), box(9, -4, 15, 4)]) if z < 60 else box(-15, -4, 15, 4)
    return small(66, [
        ("#ffc73a", between(27, 39, box(-7, -18, 7, -10))),
        ("#5a2f1a", between(31, 35, seam)),
        ("#a2572b", between(0, 50, body)),
        ("#5a2f1a", between(50, 66, grip)),
    ])


def shield():
    def half(z):
        t = z / 74
        return 33 if t > 0.55 else 33 * math.sin(math.pi / 2 * min(1, (t + 0.04) / 0.59)) ** 0.72

    def wall(z):
        crown = 5 * max(0, (z - 66) / 8)
        return rounded(max(9, 2 * half(z) - crown), 15, 4)

    def bar(z):
        # a "no entry" bar across the front
        return box(-19, -11.5, 19, -5)

    return small(74, [
        ("#ffffff", between(37, 49, bar)),
        ("#d8331d", lambda z: (box(-math.sqrt(max(0, 25**2 - (z - 43) ** 2)), -9.6, math.sqrt(max(0, 25**2 - (z - 43) ** 2)), -4) if abs(z - 43) < 24.5 else None)),
        ("#2440e6", between(0, 74, wall)),
    ])


def burger():
    wavy = lambda r, k, a, p=0: polar(lambda t: r + a * math.sin(k * t + p), 220)
    bun = lambda z: Point(0, 0).buffer(31 if z > 4 else 27 + z)
    top = lambda z: Point(0, 0).buffer(33 * math.sqrt(max(0.004, 1 - ((z - 33) / 25) ** 2)))
    spots = [(0, 0), (13, 5), (-12, 7), (4, -14), (-9, -9), (15, -9), (2, 14), (-18, -2), (20, 3)]

    def seeds(z):
        g = []
        for x, y in spots:
            h = 33 + 25 * math.sqrt(max(0, 1 - (x * x + y * y) / 33**2))
            if h - 1.6 <= z < h + 1.7:
                g.append(affinity.rotate(affinity.scale(Point(x, y).buffer(1), 3, 1.9), x * 9))
        return unary_union(g) if g else None

    return small(61, [
        ("#fff1cf", seeds),
        ("#e09a3e", between(0, 11, bun)),
        ("#7a3f22", between(11, 20, lambda z: wavy(33, 17, 0.7, z))),
        ("#ffc21f", between(20, 23, rounded(56, 56, 3))),
        ("#e23a2a", between(23, 28, Point(0, 0).buffer(29))),
        ("#5fae3c", between(28, 33, lambda z: wavy(34, 11, 2.4, z * 0.5))),
        ("#e09a3e", between(33, 58, top)),
    ])


def tiles():
    glyphs = letters()
    parts = []
    for i, (ch, tone, lift) in enumerate([("A", "#2440e6", 0), ("?", "#ff8f6b", 9), ("Z", "#1f7a46", 0)]):
        x = (i - 1) * 42
        g, w = glyphs[ch]
        g = affinity.scale(g, 0.25, 0.25, origin=(0, 0))
        a, b, c, d = g.bounds
        g = affinity.translate(g, x - (a + c) / 2, -(b + d) / 2)
        parts.append(("#ffffff", between(20 + lift, 24 + lift, g)))
        parts.append((tone, between(0, 20 + lift, rounded(37, 37, 5) if not x else affinity.translate(rounded(37, 37, 5), x))))
    return small(33, parts, 1.35)


def magnifier():
    card = affinity.translate(rounded(62, 78, 8), -6, 0)
    person = unary_union([Point(-6, 13).buffer(10.5), affinity.scale(Point(-6, -20).buffer(1), 21, 18).intersection(box(-40, -21, 40, 0))])
    ring = Point(11, 3).buffer(25).difference(Point(11, 3).buffer(18.5))
    handle = move(rounded(38, 10, 4.5), 11 + 40 * math.cos(-0.78), 3 + 40 * math.sin(-0.78), -44.7)
    return small(21, [
        ("#17182c", between(12, 21, ring)),
        ("#d8331d", between(12, 21, handle)),
        ("#aee4f2", between(12, 15, Point(11, 3).buffer(19))),
        ("#ffffff", between(7, 12, person)),
        ("#7a5cd6", between(0, 7, card)),
    ], 1.2)


def sprout():
    pot = lambda z: Point(0, 0).buffer(17 + z * 0.22) if z < 27 else Point(0, 0).buffer(27)
    hollow = lambda z: pot(z).difference(Point(0, 0).buffer(20)) if z > 27 else pot(z)
    stem = lambda z: Point(1.5 * math.sin((z - 30) / 9), 0).buffer(3)

    def leaf(side, lo, reach):
        def at(z):
            t = (z - lo) / 22
            if not 0 <= t < 1:
                return None
            wide = 11 * math.sin(math.pi * min(1, 0.1 + 0.9 * t)) ** 0.8
            return affinity.scale(Point(side * (4 + reach * t), 0).buffer(1), 6.5, max(0.9, wide))
        return at

    return small(74, [
        ("#2f8f3e", leaf(1, 50, 24)),
        ("#58b04a", leaf(-1, 42, 25)),
        ("#2f8f3e", between(30, 68, stem)),
        ("#4a2a1a", between(27, 31, Point(0, 0).buffer(20))),
        ("#e2683c", between(0, 36, hollow)),
    ])


# --- Letters ------------------------------------------------------------------

FONT = {"cap": 100, "bead": 4.4, "ratio": 0.6, "layers": 9}
CHARS = "ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789&!?.-'"


def letters():
    path = HERE.parent / "node_modules/@fontsource-variable/anybody/files/anybody-latin-standard-normal.woff2"
    font = instantiateVariableFont(TTFont(path), {"wdth": 112, "wght": 860})
    glyphs, cmap = font.getGlyphSet(), font.getBestCmap()
    pen = DecomposingRecordingPen(glyphs)
    scale = FONT["cap"] / font["OS/2"].sCapHeight
    out = {}
    for ch in CHARS:
        if ord(ch) not in cmap:
            continue
        g = glyphs[cmap[ord(ch)]]
        pen = DecomposingRecordingPen(glyphs)
        g.draw(pen)
        rings, ring = [], []
        for op, args in pen.value:
            if op == "moveTo":
                ring = [args[0]]
            elif op == "lineTo":
                ring.append(args[0])
            elif op == "qCurveTo":
                pts = list(args)
                p0 = ring[-1]
                for i, c in enumerate(pts[:-1]):
                    e = pts[-1] if i == len(pts) - 2 else ((c[0] + pts[i + 1][0]) / 2, (c[1] + pts[i + 1][1]) / 2)
                    ring += [((1 - t) ** 2 * p0[0] + 2 * t * (1 - t) * c[0] + t * t * e[0], (1 - t) ** 2 * p0[1] + 2 * t * (1 - t) * c[1] + t * t * e[1]) for t in np.linspace(0, 1, 9)[1:]]
                    p0 = e
            elif op == "curveTo":
                p0, (a, b, e) = ring[-1], args
                ring += [tuple((1 - t) ** 3 * p0[k] + 3 * t * (1 - t) ** 2 * a[k] + 3 * t * t * (1 - t) * b[k] + t**3 * e[k] for k in (0, 1)) for t in np.linspace(0, 1, 13)[1:]]
            elif op in ("closePath", "endPath") and len(ring) > 2:
                rings.append(ring)
        # non-zero winding: outer contours add, inner ones cut
        area = lambda r: sum(a[0] * b[1] - b[0] * a[1] for a, b in zip(r, r[1:] + r[:1])) / 2
        big = max(rings, key=lambda r: abs(area(r)))
        sign = math.copysign(1, area(big))
        solid = unary_union([Polygon(r).buffer(0) for r in rings if area(r) * sign > 0])
        holes = [Polygon(r).buffer(0) for r in rings if area(r) * sign < 0]
        geom = solid.difference(unary_union(holes)) if holes else solid
        out[ch] = (affinity.scale(geom, scale, scale, origin=(0, 0)), g.width * scale)
    return out


PRINTS = {"glasses": glasses, "harbour": harbour, "apple": apple, "camera": camera, "cone": cone, "crowd": crowd, "briefcase": briefcase, "shield": shield, "burger": burger, "tiles": tiles, "magnifier": magnifier, "sprout": sprout, "case": case}


def model(path, options):
    """Any STL, OBJ or 3MF from the models folder. Sliced as it lies in the
    file, so export it standing the way it should be shown. Several files that
    share a name and end in -1, -2 ... are one print in several colours."""
    files = sorted(path.parent.glob(f"{path.stem.rsplit('-1', 1)[0]}*{path.suffix}")) if path.stem.endswith("-1") else [path]
    meshes = [trimesh.load(f, force="mesh") for f in files]
    lo = np.min([m.bounds[0] for m in meshes], 0)
    hi = np.max([m.bounds[1] for m in meshes], 0)
    size = max(hi - lo)
    for m in meshes:
        m.apply_translation([-(lo[0] + hi[0]) / 2, -(lo[1] + hi[1]) / 2, -lo[2]])
        m.apply_scale(100 / size)
    height = (hi[2] - lo[2]) * 100 / size
    colours = options.get("filament", ["#f4f6fa"])
    layer = options.get("layer", max(1.0, min(1.5, height / 40)))
    bodies = [(colours[i % len(colours)], (lambda m: lambda z: section(m, z))(m)) for i, m in enumerate(meshes)]
    return {"height": height, "layer": layer, "bead": layer * 1.62, "infill": 10, "bodies": bodies}
