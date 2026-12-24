"""The fitted body must match the shopper's measurements. Needs the SMPL models.

Run from the service root:
    python -m pytest tests/test_solve_betas.py
"""
import os
import sys

import pytest

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
from app import main as M  # noqa: E402

pytestmark = pytest.mark.skipif(
    not (M.MODEL_DIR / "smpl" / "SMPL_MALE.pkl").exists(), reason="SMPL models not installed")

BODIES = {  # sex, height, weight, chest, waist, hips
    "average man": ("male", 178, 78, 100, 86, 99),
    "average woman": ("female", 165, 60, 90, 72, 98),
    "heavy man": ("male", 175, 115, 122, 118, 118),
    "heavy woman": ("female", 162, 98, 118, 108, 124),
    "slim man": ("male", 185, 65, 90, 74, 90),
}


def girths(model, rings, betas, height_cm):
    verts = M._shape_only_vertices(model, betas)
    verts = verts * (height_cm / 100 / M._measure_height(verts))
    return [float(M._measure_ring_circumference(verts, rings[r])) * 100 for r in ("chest", "waist", "hip")]


@pytest.mark.parametrize("name", BODIES)
def test_body_matches_measurements(name):
    sex, height, weight, *wanted = BODIES[name]
    model, rings = M._load_smpl_model(sex)
    betas = M.solve_betas(model, rings, height, weight, *wanted)
    assert betas.shape == (1, M.NUM_BETAS)
    assert girths(model, rings, betas, height) == pytest.approx(wanted, abs=1.0)


def test_dressed_and_plain_avatars_share_one_fit(monkeypatch):
    """A dressed avatar once stopped after 40 steps and came out the wrong size."""
    used = []

    def spy(*args, num_iters=None, **kwargs):
        used.append(num_iters)
        raise RuntimeError("stop here")

    monkeypatch.setattr(M, "solve_betas", spy)
    body = dict(sex="male", height_cm=178, weight_kg=78, chest_cm=100, waist_cm=86, hips_cm=99)
    with pytest.raises(RuntimeError):
        M.generate_avatar_mesh(**body)
    with pytest.raises(RuntimeError):
        M.generate_dressed_avatar_mesh_v2(**body, tshirt_color_hex="#2a5db0", garment_chest_cm=56)
    assert used == [None, None]
