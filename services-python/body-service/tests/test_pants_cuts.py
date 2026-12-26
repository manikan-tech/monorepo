"""Trouser cuts baked for one product. Made-up libraries, no SMPL model needed.
    python -m pytest tests/test_pants_cuts.py
"""
import asyncio

import numpy as np
import pytest
from PIL import Image

from app import main as M
from app import physics_drape as P

VERTS = np.array([[0, 0, 0], [1, 0, 0], [0, 1, 0], [0, 0, 1]], dtype=float)
FACES = np.array([[0, 2, 1], [0, 1, 3], [0, 3, 2], [1, 2, 3]])
SIZES, BUILD, HEIGHT = [32.75, 39.25, 46.75], [62.0, 78.0, 95.0], [155.0, 175.0]


def install(root, name="jeans", gender="female", delta=None):
    folder = root / name
    folder.mkdir()
    if delta is None:
        delta = np.random.default_rng(0).normal(size=(3, 3, 2, 4, 3)).astype(np.float32) * .1
    np.savez(folder / "template.npz", verts=VERTS * 1.2, faces=FACES, split=np.arange(4), split_faces=FACES,
             uv=VERTS[:, :2])
    np.savez(folder / "ref_body.npz", verts=VERTS, faces=FACES)
    np.savez(folder / "delta_library.npz", delta=delta, size_waist_cm=SIZES, build_waist_cm=BUILD, height_cm=HEIGHT,
             gender=gender)
    return delta


@pytest.fixture
def cuts(tmp_path, monkeypatch):
    monkeypatch.setattr(P, "_PANTS_CUTS_DIR", str(tmp_path))
    monkeypatch.setattr(P, "_PANTS_CUTS", {})
    # the body push-out has its own tests; here only the lookup counts
    monkeypatch.setattr(P.G, "resolve_interpenetration", lambda v, *a, **k: (v, 0))
    monkeypatch.setattr(P.PantsCutDraper, "kinematic_fit", lambda self, *a: np.full((4, 3), 5.0))
    return tmp_path


def drape(d, waist, height, flat):
    return d.drape(VERTS, FACES, waist, height, flat) - 5.0


def test_exact_at_a_bake_and_between_two(cuts):
    delta = install(cuts)
    d = P.get_pants_cut("jeans", "female")
    assert np.allclose(drape(d, 78, 175, 39.25), delta[1, 1, 1], atol=1e-6)
    assert np.allclose(drape(d, 70, 175, 39.25), (delta[1, 0, 1] + delta[1, 1, 1]) / 2, atol=1e-6)
    assert np.allclose(drape(d, 78, 165, 39.25), (delta[1, 1, 0] + delta[1, 1, 1]) / 2, atol=1e-6)


def test_nearest_size_and_clamped_body(cuts):
    delta = install(cuts)
    d = P.get_pants_cut("jeans", "female")
    assert np.allclose(drape(d, 40, 140, 30), delta[0, 0, 0], atol=1e-6)
    assert np.allclose(drape(d, 150, 200, 60), delta[2, 2, 1], atol=1e-6)


def test_hem_never_under_the_floor(cuts):
    install(cuts, delta=np.full((3, 3, 2, 4, 3), -9.0, np.float32))
    v = P.get_pants_cut("jeans", "female").drape(VERTS, FACES, 78, 175, 39.25)
    assert v[:, 1].min() == VERTS[:, 1].min()


def test_anyone_can_wear_it(cuts):
    delta = install(cuts)
    assert np.allclose(drape(P.get_pants_cut("jeans", "male"), 78, 175, 39.25), delta[1, 1, 1], atol=1e-6)


def test_own_bakes_of_the_other_gender_win(cuts):
    delta = install(cuts)
    (cuts / "jeans" / "male").mkdir()
    np.savez(cuts / "jeans" / "male" / "delta_library.npz", delta=-delta, size_waist_cm=SIZES,
             build_waist_cm=BUILD, height_cm=HEIGHT, gender="male")
    assert np.allclose(drape(P.get_pants_cut("jeans", "male"), 78, 175, 39.25), -delta[1, 1, 1], atol=1e-6)
    assert np.allclose(drape(P.get_pants_cut("jeans", "female"), 78, 175, 39.25), delta[1, 1, 1], atol=1e-6)


@pytest.mark.parametrize("name", [None, "", "not-installed", "../jeans", "jeans/../jeans"])
def test_no_or_unknown_cut_means_general_trousers(cuts, name):
    install(cuts)
    assert P.get_pants_cut(name, "female") is None


def test_broken_cut_means_general_trousers(cuts):
    install(cuts, delta=np.zeros((1, 1, 1, 4, 3), np.float32))
    assert P.get_pants_cut("jeans", "female") is None


def test_listed(cuts):
    install(cuts)
    assert P.pants_cuts() == {"jeans": {"gender": "female", "size_waist_cm": SIZES}}


def test_cloth_picture_by_colour(cuts):
    install(cuts)
    Image.new("RGB", (4, 4), (10, 20, 30)).save(cuts / "jeans" / "fabric_1e3557.jpg")
    d = P.get_pants_cut("jeans", "female")
    assert d.fabric("#1E3557").size == (4, 4)
    for colour in ("#ffffff", None, "", "../../x"):
        assert d.fabric(colour) is None


def test_listing_keeps_tees_and_trousers_apart(cuts):
    install(cuts)
    listed = asyncio.run(M.garment_cuts())
    assert [c["id"] for c in listed["pants"]] == ["jeans"]
    assert "jeans" not in [c["id"] for c in listed["tshirt"]]
