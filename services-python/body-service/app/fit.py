"""How a garment fits: where it is too tight, where it has room, and whether it goes on at all.

The drape alone cannot tell. It is always pushed outside the body, so a size far
too small still ends up around the shopper. Here the garment's own size decides:
its flat pattern is measured along level rings (waist, hips, each thigh, each
sleeve) and compared with the body inside the same ring.

    need  how much the cloth must stretch to close round the body (0.05 = 5 %)
    ease  room in cm, negative when the garment is smaller than the body

A baked cut carries its flat pattern in pattern.npz: `rest` (size, face, 3), the
flat length in metres of each face's edges 0-1, 1-2, 2-0. Garments without one use
their template, widened to the product's flat measurements.
"""
from __future__ import annotations

from typing import Dict, List, Optional

import numpy as np
from scipy.sparse import coo_matrix
from scipy.sparse.csgraph import connected_components
from scipy.spatial import ConvexHull, QhullError, cKDTree

# Stretch each kind of cloth takes: up to `ok` nobody notices, up to `max` it is
# worn tight, beyond that it does not close or cannot be pulled on. Trousers are
# woven and barely give (part of the 8 % is the body giving way at the waist).
# Cotton jersey gives far more; 20 % is also where CLO's strain map turns full red.
LIMITS = {"pants": {"ok": 0.03, "max": 0.08}, "tshirt": {"ok": 0.02, "max": 0.20}}
PANTS_SLIDE_CM = 9.0        # more room than this at the waist and trousers slide down
LOOSE_FULL_M = 0.05         # average gap to the body that counts as fully loose
LEVEL_STEP_M = 0.02
ARM_JOINTS = ([16, 18, 20, 22], [17, 19, 21, 23])   # left, right


def _edges(v: np.ndarray, f: np.ndarray) -> np.ndarray:
    return np.stack([np.linalg.norm(v[f[:, (i + 1) % 3]] - v[f[:, i]], axis=1) for i in range(3)], 1)


def _flat_corners(rest: np.ndarray) -> np.ndarray:
    """Each face laid flat from its three edge lengths: (F, 3, 2)."""
    a, b, c = np.maximum(rest.astype(float), 1e-6).T
    x = (a * a + c * c - b * b) / (2 * a)
    q = np.zeros((len(rest), 3, 2))
    q[:, 1, 0], q[:, 2, 0], q[:, 2, 1] = a, x, np.sqrt(np.maximum(c * c - x * x, 0))
    return q


def _cut(h: np.ndarray, faces: np.ndarray):
    """Where the level h = 0 crosses the faces: (face ids, [(corner, corner, t), ...])."""
    s = h[faces] > 0
    n = s.sum(1)
    ids = np.where((n == 1) | (n == 2))[0]
    s = s[ids]
    lone = np.where(s.sum(1) == 1, s.argmax(1), (~s).argmax(1))
    ends, r = [], np.arange(len(ids))
    for step in (1, 2):
        other = (lone + step) % 3
        ha, hb = h[faces[ids, lone]], h[faces[ids, other]]
        ends.append((lone, other, ha / (ha - hb)))
    return ids, r, ends


def _tape(verts, faces, center, normal) -> float:
    """A tape measure round the body in a plane (it bridges hollows, like a real one)."""
    h = (verts - center) @ normal
    ids, r, ends = _cut(h, faces)
    if len(ids) < 3:
        return 0.0
    f = faces[ids]
    p = np.concatenate([verts[f[r, a]] + (verts[f[r, b]] - verts[f[r, a]]) * t[:, None] for a, b, t in ends])
    u = np.cross(normal, [0, 0, 1.] if abs(normal[2]) < .9 else [1., 0, 0])
    u /= np.linalg.norm(u)
    try:
        return float(ConvexHull(np.stack([p @ u, p @ np.cross(normal, u)], 1)).area)   # a flat hull's outline
    except QhullError:
        return 0.0


def _fork(y, edges) -> float:
    """The height where the trousers part: below it the cloth falls into two legs."""
    lo, hi = y.min(), y.max()
    for _ in range(14):
        cut = (lo + hi) / 2
        e = edges[(y[edges] < cut).all(1)]
        ids = np.where(y < cut)[0]
        label = connected_components(coo_matrix((np.ones(len(e)), e.T), (len(y),) * 2), False)[1][ids]
        big = (np.bincount(label) > .2 * len(ids)).sum()
        lo, hi = (cut, hi) if big >= 2 else (lo, cut)
    return lo


class Shape:
    """A garment's rings, read off its template once: each runs round the waist, a
    thigh or a sleeve on the cloth itself, so it stays whole however the hem hangs."""

    def __init__(self, category: str, verts, faces, ref_verts, lbs_weights):
        self.category, self.faces = category, np.asarray(faces)
        faces, joint = self.faces, lbs_weights.argmax(1)
        self.side = np.zeros(len(verts), int)                 # 1 left, -1 right leg or sleeve, 0 the main part
        e = np.sort(np.concatenate([faces[:, [0, 1]], faces[:, [1, 2]], faces[:, [2, 0]]]), 1)
        e, n = np.unique(e, axis=0, return_counts=True)
        rim = np.zeros(len(verts), bool)
        rim[e[n == 1]] = True
        y = verts[:, 1]
        self.at = y.copy()                                    # where along its part each point sits
        mid = (y.min() + y.max()) / 2
        if category == "pants":
            low = _fork(y, e)
            below = y < low
            self.side[below] = np.where(verts[below, 0] > 0, 1, -1)
            span = {0: (low + .01, y[rim & (y > mid)].min() - .003)}
            for s in (1, -1):
                span[s] = (y[rim & (y < mid) & (self.side == s)].max() + .003, low - .02)
        else:
            near = joint[cKDTree(ref_verts).query(verts)[1]]
            for s, ids in zip((1, -1), ARM_JOINTS):
                self.side[np.isin(near, ids)] = s
            fs = self.side[faces]
            fork = np.unique(faces[fs.min(1) != fs.max(1)])   # the armholes
            span = {0: (y[rim & (y < mid) & (self.side == 0)].max() + .003, y[fork].min() - .01)}
            for s, ids in zip((1, -1), ARM_JOINTS):
                d = ref_verts[joint == ids[1]].mean(0) - ref_verts[joint == ids[0]].mean(0)
                m = self.side == s
                self.at[m] = -(verts[m] @ (d / np.linalg.norm(d)))   # falls towards the hand
                hole = fork[self.side[fork] == s]
                span[s] = (self.at[m & rim].max() + .003, self.at[hole].min() - .003)
        fs = self.side[faces]
        self.rings = []                                       # (part, position, faces, cuts)
        for part, (lo, hi) in span.items():
            own = np.where((fs == part).sum(1) >= 2)[0] if part else np.where((fs == 0).any(1) | (category == "pants"))[0]
            if category == "tshirt":
                own = np.where((fs == part).all(1))[0]
            for lvl in np.linspace(hi, lo, max(2, int(round((hi - lo) / LEVEL_STEP_M)) + 1)) if hi > lo else []:
                ids, _, ends = _cut(self.at - lvl, faces[own])
                if len(ids) > 5:
                    self.rings.append((part, lvl, own[ids], ends))

    def girths(self, corners) -> np.ndarray:
        """Length of cloth round each ring, in the unit of the flat faces."""
        out = []
        for _, _, ids, ends in self.rings:
            q, r = corners[ids], np.arange(len(ids))
            p = [q[r, a] + (q[r, b] - q[r, a]) * t[:, None] for a, b, t in ends]
            out.append(np.linalg.norm(p[0] - p[1], axis=1).sum())
        return np.array(out)

    def pattern_girths(self, rest) -> np.ndarray:
        """(size, ring) in metres, from a cut's flat pattern."""
        return np.stack([self.girths(_flat_corners(r)) for r in rest])

    def main_rings(self):
        """(ring ids, how far down from the waist to the widest hip each sits, 0 to 1)."""
        main = np.array([i for i, r in enumerate(self.rings) if r[0] == 0])
        at = np.array([self.rings[i][1] for i in main])
        return main, np.clip((at[0] - at) / (.75 * (at[0] - at[-1])), 0, 1)

    def template_girths(self, sizes: List[Dict[str, Optional[float]]]) -> np.ndarray:
        """(size, ring) in metres for a garment without a pattern, from the product's
        flat measurements (half girths, in cm). Legs and sleeves are not measured for
        these products, so they stay unknown (nan)."""
        main, down = self.main_rings()
        out = np.full((len(sizes), len(self.rings)), np.nan)
        for row, s in zip(out, sizes):
            if self.category == "pants":
                waist = s.get("waist") or np.nan
                row[main] = (waist + down * ((s.get("hip") or waist * 1.14) - waist)) / 50
            else:
                row[main] = (s.get("chest") or np.nan) / 50
        return out


def _smooth(x, faces, rounds):
    e = np.concatenate([faces[:, [0, 1]], faces[:, [1, 2]], faces[:, [2, 0]]])
    e = np.concatenate([e, e[:, ::-1]])
    n = np.maximum(np.bincount(e[:, 0], minlength=len(x)), 1)
    for _ in range(rounds):
        x = .5 * x + .5 * np.bincount(e[:, 0], weights=x[e[:, 1]], minlength=len(x)) / n
    return x


def _around_body(shape: Shape, g, body, body_faces, joint) -> np.ndarray:
    """Girth of the body inside each ring, where the ring sits now."""
    arm = np.isin(joint, ARM_JOINTS[0] + ARM_JOINTS[1])
    trunk = body_faces[~arm[body_faces].any(1)]
    tris = {0: trunk}
    for s, ids in zip((1, -1), ARM_JOINTS):
        tris[s] = trunk[np.sign(body[trunk][:, :, 0].mean(1)) == s] if shape.category == "pants" \
            else body_faces[np.isin(joint, ids)[body_faces].all(1)]
    out = []
    for part, _, ids, ends in shape.rings:
        f, r = shape.faces[ids], np.arange(len(ids))
        p = np.concatenate([g[f[r, a]] + (g[f[r, b]] - g[f[r, a]]) * t[:, None] for a, b, t in ends])
        c = p.mean(0)
        n = np.linalg.svd(p - c, full_matrices=False)[2][2]
        if shape.category == "pants" or part == 0:            # level, give or take what a belly tilts it
            n = n * np.sign(n[1] or 1)
            n = n if n[1] > .9 else np.array([0, 1., 0])
        out.append(_tape(body, tris[part], c, n))
    return np.array(out)


def _zones(shape: Shape, body, cloth) -> Dict[str, tuple]:
    """The few places a shopper knows, for one size: {name: (body cm, garment cm)}."""
    r = [(p, at, b * 100, c * 100) for (p, at, _, _), b, c in zip(shape.rings, body, cloth)
         if b > .05 and np.isfinite(c)]
    main, side = [q for q in r if q[0] == 0], [q for q in r if q[0] != 0]
    if not main:
        return {}

    def tightest(rings):
        return max(rings, key=lambda q: q[2] / max(q[3], 1e-6))[2:]
    hi, lo, z = main[0][1], main[-1][1], {}
    if shape.category == "pants":
        z["waist"] = tightest([q for q in main if q[1] > hi - .03])
        z["hips"] = tightest([q for q in main if q[1] <= hi - .06] or main[-1:])
        if side:
            hi, lo = max(q[1] for q in side), min(q[1] for q in side)
            z["thighs"] = tightest([q for q in side if q[1] > hi - .12])
            z["calves"] = tightest([q for q in side if q[1] < lo + .55 * (hi - lo)])
    else:
        z["chest"] = tightest([q for q in main if q[1] > hi - .12])
        z["waist"] = tightest([q for q in main if lo + .10 < q[1] <= hi - .12] or main)
        z["hips"] = tightest([q for q in main if q[1] <= lo + .10])
        if side:
            z["upper arms"] = tightest(side)
    return z


def verdict(category: str, zones: Dict[str, tuple]) -> dict:
    """no = does not go on, tight, good, or loose (trousers that slide down)."""
    lim, out, state = LIMITS[category], [], "good"
    for name, (body, cloth) in zones.items():
        need = body / max(cloth, 1e-6) - 1
        s = "no" if need > lim["max"] else "tight" if need > lim["ok"] else "good"
        if category == "pants" and name == "waist" and cloth - body > PANTS_SLIDE_CM:
            s = "loose"
        out.append({"zone": name, "state": s, "body_cm": round(body, 1), "garment_cm": round(cloth, 1),
                    "ease_cm": round(cloth - body, 1), "stretch_pct": round(max(need, 0) * 100, 1)})
    for s in ("loose", "tight", "no"):
        if any(z["state"] == s for z in out):
            state = s
    return {"state": state, "zones": out}


def analyse(shape: Shape, garment_verts, body_verts, body_faces, lbs_weights, scale: float,
            girths: np.ndarray, size: int, labels: Optional[List[str]] = None,
            natural=None, tape: Optional[Dict[str, float]] = None, from_tags: bool = False):
    """Returns (value per garment point, report).

    value: 0 touches the body without stretch, -1 the cloth's limit (lower = beyond
    it), +1 very loose. `girths` holds the rings of every size on offer (pattern_girths
    or template_girths) and `size` says which of them is worn. `natural` is the
    garment's template on this body: the verdict is taken where a garment is meant to
    sit, so a size that has slid down does not change what is said of the others.
    `tape` is the shopper's own chest, waist and hips in cm. `from_tags` says the
    girths come from a size chart: its waist and hips are then held against the
    shopper's, as the chart means them."""
    g, body, body_faces = garment_verts * scale, body_verts * scale, np.asarray(body_faces)
    round_body = _around_body(shape, g, body, body_faces, lbs_weights.argmax(1))
    tape = tape or {}
    if from_tags and shape.category == "pants" and tape.get("waist") and tape.get("hips"):
        main, down = shape.main_rings()
        round_body[main] = (tape["waist"] + down * (tape["hips"] - tape["waist"])) / 100
        natural = None

    # gap between cloth and skin, less the few millimetres every drape keeps
    tri = body[body_faces]
    fn = np.cross(tri[:, 1] - tri[:, 0], tri[:, 2] - tri[:, 0])
    vn = np.zeros_like(body)
    for k in range(3):
        np.add.at(vn, body_faces[:, k], fn)
    vn /= np.linalg.norm(vn, axis=1, keepdims=True) + 1e-12
    dist, near = cKDTree(body).query(g)
    along = np.abs(np.einsum("ij,ij->i", g - body[near], vn[near]))
    gap = np.maximum(np.where(dist < .03, along, dist) - .007, 0)

    lim = LIMITS[shape.category]
    need, ring_gap = np.zeros(len(g)), np.zeros(len(g))
    part = np.array([r[0] for r in shape.rings])
    at = np.array([r[1] for r in shape.rings])
    for p in np.unique(part):
        k = np.where((part == p) & (round_body > .05) & np.isfinite(girths[size]))[0][::-1]      # np.interp wants rising positions
        m = shape.side == p
        if not len(k) or not m.any():
            continue
        h, b, c = shape.at[m], round_body[k], np.maximum(girths[size][k], 1e-6)
        fade = 1.0
        if shape.category == "tshirt" and p == 0:             # no ring above the armpits: let it die out
            fade = np.clip(1 - (h - at[k[-1]]) / .12, 0, 1)
        need[m] = np.interp(h, at[k], b / c - 1) * fade
        ring_gap[m] = np.interp(h, at[k], np.maximum(c - b, 0) / (2 * np.pi)) * fade
    touch = np.clip(1.15 - gap / .04, .3, 1)
    tight = np.maximum(need, 0) / lim["max"] * touch
    loose = np.clip((gap + ring_gap) / 2 / LOOSE_FULL_M, 0, 1.2)
    value = _smooth(np.where(need > 0, -tight, loose), shape.faces, 6)

    meant = round_body if natural is None else \
        _around_body(shape, natural * scale, body, body_faces, lbs_weights.argmax(1))
    zones = [_zones(shape, meant, c) for c in girths]
    if tape.get("chest") and shape.category == "tshirt":      # the widest part can lie above the armholes
        for z in zones:
            z["chest"] = (max(z["chest"][0], tape["chest"]), z["chest"][1])
    report = {"category": shape.category, **verdict(shape.category, zones[size])}
    if labels:
        report["size"] = labels[size]
        report["sizes"] = {n: verdict(shape.category, z)["state"] for n, z in zip(labels, zones)}
        report["best"] = best_size(shape.category, zones, labels)
    return value.astype(np.float32), report


def best_size(category: str, zones: List[Dict[str, tuple]], labels: List[str]) -> Optional[str]:
    """The smallest size that goes on without being tight, else the biggest that goes on."""
    order = sorted(range(len(labels)), key=lambda i: next(iter(zones[i].values()), (0, 0))[1])
    states = {i: verdict(category, zones[i])["state"] for i in order}
    for i in order:
        if states[i] in ("good", "loose"):
            return labels[i]
    worn = [i for i in order if states[i] == "tight"]
    return labels[worn[-1]] if worn else None
