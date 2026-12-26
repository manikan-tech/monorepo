"""Fit report on plain tubes, whose girths are known. No SMPL model needed.
    python -m pytest tests/test_fit.py
"""
import numpy as np
import pytest
import trimesh

from app import fit as FT
from app.garment import closest_on_body


def tube(radius, y0, y1, x=0.0, rings=30, around=64):
    y, a = np.meshgrid(np.linspace(y0, y1, rings), np.linspace(0, 2 * np.pi, around, endpoint=False), indexing="ij")
    v = np.stack([x + radius * np.cos(a), y, radius * np.sin(a)], -1).reshape(-1, 3)
    i, j = np.meshgrid(np.arange(rings - 1), np.arange(around), indexing="ij")
    p, q = i * around + j, i * around + (j + 1) % around
    f = np.concatenate([np.stack([p, p + around, q], -1).reshape(-1, 3),
                        np.stack([q, p + around, q + around], -1).reshape(-1, 3)])
    return v, f


def person(radius):
    """A trunk and two arms, far from it, so only the trunk carries a shirt body."""
    v, f = tube(radius, 0, 1.0)
    parts, joints = [v], [np.zeros(len(v), int)]
    for x, ids in ((.6, (16, 18)), (-.6, (17, 19))):
        a, g = tube(.04, 0, 1.0, x)
        f = np.concatenate([f, g + sum(map(len, parts))])
        parts.append(a)
        joints.append(np.where(a[:, 1] > .5, *ids))
    joints = np.concatenate(joints)
    return np.concatenate(parts), f, np.eye(24)[joints]


def report(body_radius, cloth_radii, worn=0):
    body, faces, weights = person(body_radius)
    v, f = tube(.16, .2, .8)
    s = FT.Shape.__new__(FT.Shape)
    s.category, s.faces, s.side, s.at = "tshirt", f, np.zeros(len(v), int), v[:, 1].copy()
    s.rings = []
    for level in np.linspace(.78, .22, 12):
        ids, _, ends = FT._cut(s.at - level, f)
        s.rings.append((0, level, ids, ends))
    rest = [FT._edges(tube(r, .2, .8)[0], f) for r in cloth_radii]
    wear = v * [max(body_radius + .007, cloth_radii[worn]) / .16, 1, max(body_radius + .007, cloth_radii[worn]) / .16]
    return FT.analyse(s, wear, body, faces, weights, 1.0, s.pattern_girths(rest), worn, list("SML")[:len(rest)])


def test_room_is_the_difference_of_the_two_girths():
    value, r = report(.15, [.18])
    chest = next(z for z in r["zones"] if z["zone"] == "chest")
    assert chest["body_cm"] == pytest.approx(2 * np.pi * 15, abs=.3)
    assert chest["ease_cm"] == pytest.approx(2 * np.pi * 3, abs=.4)
    assert r["state"] == "good" and (value > 0).all()


@pytest.mark.parametrize("stretch, state", [(.01, "good"), (.10, "tight"), (.30, "no")])
def test_states_follow_the_stretch_the_cloth_needs(stretch, state):
    value, r = report(.15 * (1 + stretch), [.15])
    assert r["state"] == state
    if state != "good":
        limit = FT.LIMITS["tshirt"]["max"]
        assert np.median(value) == pytest.approx(-stretch / limit, abs=.08)


def test_every_size_is_judged_and_the_smallest_that_fits_is_best():
    _, r = report(.15, [.12, .14, .17])
    assert r["sizes"] == {"S": "no", "M": "tight", "L": "good"} and r["best"] == "L"


def test_no_size_goes_on():
    assert report(.30, [.12, .14])[1]["best"] is None


def test_fast_closest_point_is_trimesh_s():
    body = trimesh.creation.icosphere(subdivisions=4, radius=.2)
    points = np.random.default_rng(1).normal(size=(2000, 3)) * .15
    _, a, _ = trimesh.proximity.closest_point(body, points)
    close, b, face = closest_on_body(body, points)
    assert np.allclose(a, b, atol=1e-6)
    assert np.allclose(np.linalg.norm(points - close, axis=1), b, atol=1e-6)
