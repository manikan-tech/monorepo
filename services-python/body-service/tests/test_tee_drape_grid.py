"""Grid lookup of the tee's delta library, with and without a belly axis.

Small made-up libraries, no SMPL model needed. Run from the service root:
    python -m pytest tests/test_tee_drape_grid.py
"""
import os
import sys

import numpy as np
import pytest

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
from app import physics_drape as P  # noqa: E402

VERTS = np.array([[0, 0, 0], [1, 0, 0], [0, 1, 0], [0, 0, 1]], dtype=float)
FACES = np.array([[0, 2, 1], [0, 1, 3], [0, 3, 2], [1, 2, 3]])
BELLY = dict(belly_extra_cm=[0, 8, 16], build_waist_cm=[72, 80, 88, 96, 104], height_cm=[162, 175, 188])


def make(folder, delta, **axes):
    np.savez(folder / "template.npz", verts=VERTS, faces=FACES)
    np.savez(folder / "ref_body.npz", verts=VERTS * 0.9, faces=FACES)
    np.savez(folder / "delta_library.npz", delta=delta, **axes)
    return P.PhysicsDraper(str(folder))


def random_delta(*grid):
    return np.random.default_rng(0).normal(size=grid + (4, 3)).astype(np.float32)


@pytest.fixture
def belly(tmp_path):
    return make(tmp_path, random_delta(5, 5, 3, 3), **BELLY)


def old_interp(delta, size_idx, build_frac, height_frac):
    """The lookup as it was before the belly axis."""
    i0, k0 = int(np.floor(build_frac)), int(np.floor(height_frac))
    fb, fh = build_frac - i0, height_frac - k0
    acc = np.zeros_like(delta[0, 0, 0])
    for di, wb in ((0, 1 - fb), (1, fb)):
        for dk, wh in ((0, 1 - fh), (1, fh)):
            if wb * wh:
                acc += wb * wh * delta[size_idx, min(i0 + di, 4), min(k0 + dk, 4)]
    return acc


def test_library_without_belly_is_unchanged(tmp_path):
    delta = random_delta(5, 5, 5)
    d = make(tmp_path, delta)
    rng = np.random.default_rng(1)
    for chest, height, flat in zip(rng.uniform(75, 125, 200), rng.uniform(155, 195, 200), rng.uniform(40, 72, 200)):
        at = d.grid_coords(chest, height, flat)
        for waist in (None, 60.0, 130.0):
            got = d._interp_delta(*at, d.belly_coord(chest, waist))
            assert np.array_equal(got, old_interp(delta, *at))


@pytest.mark.parametrize("extra,expected", [(0, 0), (8, 1), (16, 2), (4, .5), (12, 1.5), (-6, 0), (40, 2)])
def test_belly_is_waist_beyond_normal_for_the_chest(belly, extra, expected):
    # chest 96 is halfway between two builds, so its normal waist is 84
    assert belly.belly_coord(96.0, 84.0 + extra) == pytest.approx(expected)


def test_unknown_waist_means_normal_waist(belly):
    assert belly.belly_coord(96.0, None) == 0.0


def test_exact_at_every_node_and_linear_between(belly):
    for i, chest in enumerate(belly.build_axis):
        for k, height in enumerate(belly.height_axis):
            for m, extra in enumerate(belly.belly_axis):
                at = belly.grid_coords(chest, height, 50.0)
                got = belly._interp_delta(*at, belly.belly_coord(chest, belly.build_waist[i] + extra))
                np.testing.assert_allclose(got, belly.delta[1, i, k, m], atol=1e-6)
    mid = belly._interp_delta(1, 1.5, 0.5, 1.5)
    np.testing.assert_allclose(mid, belly.delta[1, 1:3, 0:2, 1:3].mean(axis=(0, 1, 2)), atol=1e-6)


def test_waist_changes_the_drape(belly, monkeypatch):
    monkeypatch.setattr(belly, "kinematic_fit", lambda *a, **k: VERTS.copy())
    monkeypatch.setattr(P.G, "resolve_interpenetration", lambda g, *a, **k: (g, 0))

    def drape(**kw):
        return belly.drape(VERTS, FACES, None, chest_cm=100.0, height_cm=175.0,
                           garment_chest_cm=50.0, body_chest_cm=100.0, **kw)[0]
    np.testing.assert_allclose(drape(waist_cm=104.0) - VERTS, belly.delta[1, 2, 1, 2], atol=1e-6)
    np.testing.assert_allclose(drape() - VERTS, belly.delta[1, 2, 1, 0], atol=1e-6)


@pytest.mark.parametrize("grid,axes", [
    ((5, 5, 5), BELLY),                                                   # axis given, dimension missing
    ((5, 5, 3, 3), {k: v for k, v in BELLY.items() if k != "build_waist_cm"}),
    ((5, 5, 3, 2), BELLY),                                                # wrong number of belly nodes
    ((5, 5, 5, 3), {k: v for k, v in BELLY.items() if k != "height_cm"} | {"height_cm": [162, 175, 188]}),
    ((5, 5, 3, 3), BELLY | {"build_waist_cm": [72, 80]}),
])
def test_library_that_does_not_fit_its_axes_is_refused(tmp_path, grid, axes):
    with pytest.raises(ValueError):
        make(tmp_path, random_delta(*grid), **axes)


GARMENTS = os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), "models", "garments")


@pytest.mark.parametrize("folder, sizes, has_belly", [
    ("tee_cuts/relaxed-tee", [52, 56, 60, 64, 68], True), ("tshirt_physics", P.SIZE_CHEST_CM, False)])
def test_libraries_in_the_repo_load(folder, sizes, has_belly):
    draper = P.PhysicsDraper(os.path.join(GARMENTS, folder))
    assert draper.size_axis == sizes
    assert np.isfinite(draper.delta).all()
    assert (draper.belly_axis is not None) == has_belly


@pytest.fixture
def cuts(tmp_path, monkeypatch):
    """A general library plus cuts "boxy" and "slim", and a broken one."""
    for name, size in (("general", 3), ("cuts/boxy", 2), ("cuts/slim", 1)):
        (tmp_path / name).mkdir(parents=True)
        make(tmp_path / name, random_delta(size, 5, 5), size_chest_cm=[50, 60, 70][:size])
    (tmp_path / "cuts/broken").mkdir()
    monkeypatch.setattr(P, "_ASSET_DIR", str(tmp_path / "general"))
    monkeypatch.setattr(P, "_CUTS_DIR", str(tmp_path / "cuts"))
    monkeypatch.setattr(P, "_DRAPERS", {})
    monkeypatch.setattr(P, "DEFAULT_TEE_CUT", "")


def test_each_product_gets_its_own_cut(cuts):
    assert P.tee_cuts() == {"boxy": [50, 60], "slim": [50]}
    assert len(P.get_draper("boxy").size_axis) == 2
    assert len(P.get_draper("slim").size_axis) == 1
    assert P.get_draper("boxy") is P.get_draper("boxy")


@pytest.mark.parametrize("cut", [None, "", "missing", "broken", "../general", "cuts/boxy", "BOXY"])
def test_no_cut_or_a_bad_one_gives_the_general_shirt(cuts, cut):
    assert len(P.get_draper(cut).size_axis) == 3


def test_default_cut_setting(cuts, monkeypatch):
    monkeypatch.setattr(P, "DEFAULT_TEE_CUT", "slim")
    assert len(P.get_draper().size_axis) == 1
    assert len(P.get_draper("missing").size_axis) == 1
    assert len(P.get_draper("boxy").size_axis) == 2
    monkeypatch.setattr(P, "DEFAULT_TEE_CUT", "missing")
    assert len(P.get_draper().size_axis) == 3


def test_two_cuts_keep_their_own_binding(tmp_path):
    """The binding cache once had one entry for every tee library."""
    (tmp_path / "a").mkdir(), (tmp_path / "b").mkdir()
    a = make(tmp_path / "a", random_delta(5, 5, 5))
    np.savez(tmp_path / "b/template.npz", verts=VERTS * 1.5, faces=FACES)
    for name in ("ref_body", "delta_library"):
        (tmp_path / "b" / f"{name}.npz").write_bytes((tmp_path / "a" / f"{name}.npz").read_bytes())
    b = P.PhysicsDraper(str(tmp_path / "b"))
    assert not np.allclose(a.binding["offset"], b.binding["offset"])
