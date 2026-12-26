"""A shirt worn over trousers: none of the trousers may come through it."""
import numpy as np
import trimesh

from app import layering as L


def _tube(radius, low, high, rows=40, around=80):
    """An upright tube, open at both ends, faces outwards. radius(angle, y) in metres."""
    a, y = np.meshgrid(np.arange(around) * 2 * np.pi / around, np.linspace(low, high, rows + 1))
    r = radius(a, y)
    v = np.stack([r * np.sin(a), y, r * np.cos(a)], -1).reshape(-1, 3)
    i, j = np.meshgrid(np.arange(around), np.arange(rows))
    k, n = (j * around + i).ravel(), (j * around + (i + 1) % around).ravel()
    return v, np.concatenate([np.stack([k, n, n + around], 1), np.stack([k, n + around, k + around], 1)])


def _shirt():
    return _tube(lambda a, y: np.full_like(a, 0.20), 0.5, 1.0)


def _with_fold():
    """Trousers with one narrow fold standing 5 cm off the hip, from below the hem up."""
    return _tube(lambda a, y: 0.19 + 0.05 * np.exp(-((a - 1.5) / 0.15) ** 2), 0.0, 0.8, 64, 160)


def test_a_fold_is_pressed_under_the_shirt():
    (sv, sf), (tv, tf) = _shirt(), _with_fold()
    out, info = L.tuck_under(tv, tf, sv, sf)
    covered = tv[:, 1] > 0.52
    assert np.hypot(tv[covered, 0], tv[covered, 2]).max() > 0.235
    assert np.hypot(out[covered, 0], out[covered, 2]).max() < 0.20
    assert info["left"] == 0
    # well below the hem the fold hangs as it was baked, and nothing is torn between
    assert np.allclose(out[tv[:, 1] < 0.3], tv[tv[:, 1] < 0.3])
    e = L._edges(tf)
    length = lambda v: np.linalg.norm(v[e[:, 0]] - v[e[:, 1]], axis=1)
    assert (length(out) / length(tv)).max() < 1.8


def test_trousers_already_inside_are_left_alone():
    (sv, sf), (tv, tf) = _shirt(), _tube(lambda a, y: np.full_like(a, 0.19), 0.0, 0.8)
    out, info = L.tuck_under(tv, tf, sv, sf)
    assert info["tucked"] == 0 and np.array_equal(out, tv)


def test_pressed_cloth_does_not_enter_the_body():
    (sv, sf), (tv, tf) = _shirt(), _with_fold()
    body = trimesh.Trimesh(*_tube(lambda a, y: np.full_like(a, 0.1985), -0.1, 1.1, 60, 160), process=False)
    out, _ = L.tuck_under(tv, tf, sv, sf, body_mesh=body)
    moved = np.linalg.norm(out - tv, axis=1) > 1e-6
    assert moved.any()
    assert np.hypot(out[moved, 0], out[moved, 2]).min() > 0.1983
