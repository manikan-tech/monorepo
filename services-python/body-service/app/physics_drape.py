"""
Pipeline 2 runtime: physics-baked drape via a precomputed delta library.

Offline (Phase 4) we baked a real cloth simulation at every point of a
5x5x5 grid (catalog size x body build x height), for the locked recipe
(q4000 mesh, self-collision OFF, relaxed pose, boxify 0.65, hem-resampled
template) and stored, per grid point, the *delta* between the settled physics
mesh and its cheap kinematic fit. Every mesh shares the template's vertex
ordering, so the deltas are directly interpolable.

At runtime we do NOT simulate. We:
  1. kinematically fit the same clean template to the (relaxed-pose) body,
     using the identical steps the deltas were baked against,
  2. bilinearly interpolate the drape delta from the body's build/height within
     the chosen size's slab (size is a discrete catalog choice, never blended);
     a library baked with a belly axis is also interpolated over the waist,
  3. add it -> a physics-quality drape in milliseconds.

Validated end-to-end: holdout interpolation error 0.7-2.6 mm mean (80-93% of the
drape signal captured), self-intersection ~0.
"""
import math
import os
import re
import time
import logging
from typing import Optional

import numpy as np

from . import garment as G
from .config import DEFAULT_TEE_CUT

logger = logging.getLogger(__name__)

# physics_drape.py lives in app/, while models/ sits at the service root (a
# sibling of app/) — hence the extra os.path.dirname versus the source repo's
# flat backend/ layout (mirrors garment.py's GARMENT_DIR adjustment).
_ASSET_DIR = os.path.join(os.path.dirname(os.path.dirname(__file__)), "models", "garments", "tshirt_physics")
# Cuts baked for single products, one folder each, with the same three files.
_CUTS_DIR = os.path.join(os.path.dirname(_ASSET_DIR), "tee_cuts")
_CUT_ID = re.compile(r"[a-z0-9]+(-[a-z0-9]+)*")

# Grid axes — MUST match tools/drape_bake/phase4_grid.py exactly. They apply to
# a library that does not carry its own axes (see PhysicsDraper).
BUILD_CHEST_CM = [84.0, 92.0, 100.0, 108.0, 116.0]   # build axis, keyed on chest
SIZE_CHEST_CM = [44.0, 50.0, 56.0, 62.0, 68.0]       # S, M, L, XL, XXL (flat chest)
HEIGHT_CM = [162.0, 169.0, 175.0, 181.0, 188.0]      # height axis
RELAXED_SHOULDER_ANGLE = 0.65                        # matches the baked grid's pose


def _frac_index(nodes, value: float) -> float:
    """Map a measurement to a fractional grid index via piecewise-linear inverse
    interpolation over the (monotonic, possibly non-uniform) node values.
    Clamped to the grid's range so out-of-range bodies use the nearest edge."""
    nodes = np.asarray(nodes, dtype=float)
    value = float(np.clip(value, nodes[0], nodes[-1]))
    for i in range(len(nodes) - 1):
        if value <= nodes[i + 1]:
            return i + (value - nodes[i]) / (nodes[i + 1] - nodes[i])
    return float(len(nodes) - 1)


def _pattern_in(folder: str) -> Optional[np.ndarray]:
    """Flat length of every face's edges per size (see fit.py), or None."""
    path = os.path.join(folder, "pattern.npz")
    return np.load(path)["rest"].astype(np.float64) if os.path.isfile(path) else None


class PhysicsDraper:
    """Loads the delta library + clean template once; drapes bodies cheaply.

    delta_library.npz holds `delta` in one of two shapes:
      (size, build, height, V, 3)         today's 5x5x5 grid
      (size, build, height, belly, V, 3)  a grid that also has belly bodies
    The belly shape needs two more arrays: `belly_extra_cm`, the axis, and
    `build_waist_cm`, the normal waist of each build. A body's belly position is
    its waist minus the normal waist for its chest. Without that axis two
    shoppers with the same chest and height get the same delta, however big the
    stomach. A library may also carry `size_chest_cm`, `build_chest_cm` and
    `height_cm`; the constants above are used for any that are missing."""

    def __init__(self, asset_dir: str = _ASSET_DIR, delta_dir: Optional[str] = None):
        tpl = np.load(os.path.join(asset_dir, "template.npz"))
        self.template_verts = tpl["verts"].astype(np.float64)
        self.template_faces = tpl["faces"].astype(np.int64)

        rb = np.load(os.path.join(asset_dir, "ref_body.npz"))
        self.ref_verts = rb["verts"].astype(np.float64)
        self.ref_faces = rb["faces"].astype(np.int64)

        # the same shirt baked on the other gender only brings its own library
        lib = np.load(os.path.join(delta_dir or asset_dir, "delta_library.npz"))
        delta = lib["delta"].astype(np.float32)

        def axis(name, default):
            return [float(x) for x in lib[name]] if name in lib.files else default
        self.size_axis = axis("size_chest_cm", SIZE_CHEST_CM)
        self.build_axis = axis("build_chest_cm", BUILD_CHEST_CM)
        self.height_axis = axis("height_cm", HEIGHT_CM)
        self.belly_axis = axis("belly_extra_cm", None)
        self.build_waist = axis("build_waist_cm", None)
        if delta.ndim == 5:
            if self.belly_axis is not None:
                raise ValueError("library has belly_extra_cm but its delta has no belly dimension")
            delta = delta[:, :, :, None]               # one belly node, so one code path below
        elif self.belly_axis is None or self.build_waist is None:
            raise ValueError("a delta with a belly dimension needs belly_extra_cm and build_waist_cm")
        self.delta = delta                             # (size, build, height, belly, V, 3)
        grid = (len(self.size_axis), len(self.build_axis), len(self.height_axis),
                len(self.belly_axis) if self.belly_axis is not None else 1)
        if delta.shape[:4] != grid or delta.shape[4:] != (len(self.template_verts), 3):
            raise ValueError(f"delta shape {delta.shape} does not match grid {grid} "
                             f"and template {len(self.template_verts)} verts")
        if self.build_waist is not None and len(self.build_waist) != len(self.build_axis):
            raise ValueError("build_waist_cm needs one waist per build")

        self.uv = G._compute_planar_uv(self.template_verts)
        self.pattern = _pattern_in(asset_dir)
        # Bind the template to the relaxed reference body ONCE (same binding the
        # grid used); deform re-projects it onto each runtime body in-order.
        self.binding = G.bind_garment(self.template_verts, self.ref_verts, self.ref_faces,
                                      "physics:" + os.path.abspath(asset_dir))
        logger.info("PhysicsDraper ready: template=%d verts, delta lib %s",
                    len(self.template_verts), tuple(self.delta.shape))

    def grid_coords(self, chest_cm: float, height_cm: float, garment_chest_cm: float):
        """(size_idx discrete, build_frac, height_frac). Size selects an exact
        slab (nearest catalog size) — never interpolated across sizes."""
        size_idx = int(np.argmin([abs(garment_chest_cm - s) for s in self.size_axis]))
        build_frac = _frac_index(self.build_axis, chest_cm)
        height_frac = _frac_index(self.height_axis, height_cm)
        return size_idx, build_frac, height_frac

    def belly_coord(self, chest_cm: float, waist_cm: Optional[float]) -> float:
        """Fractional belly index, clamped to the grid. 0.0 when the library has
        no belly axis or the waist is unknown (treated as a normal waist)."""
        if self.belly_axis is None:
            return 0.0
        extra = 0.0 if waist_cm is None else \
            waist_cm - float(np.interp(chest_cm, self.build_axis, self.build_waist))
        return _frac_index(self.belly_axis, extra)

    def _interp_delta(self, size_idx: int, build_frac: float, height_frac: float,
                      belly_frac: float = 0.0) -> np.ndarray:
        """Linear over build x height (x belly) within the selected size slab."""
        i0, k0, m0 = (int(np.floor(x)) for x in (build_frac, height_frac, belly_frac))
        fb, fh, fw = build_frac - i0, height_frac - k0, belly_frac - m0
        acc = np.zeros_like(self.delta[0, 0, 0, 0])
        # a weight is 0 whenever its upper node would be past the end of the axis
        for di, wb in ((0, 1 - fb), (1, fb)):
            for dk, wh in ((0, 1 - fh), (1, fh)):
                for dm, wm in ((0, 1 - fw), (1, fw)):
                    w = wb * wh * wm
                    if w:
                        acc += w * self.delta[size_idx, i0 + di, k0 + dk, m0 + dm]
        return acc

    def kinematic_fit(self, body_verts, body_faces, lbs_weights,
                      garment_chest_cm, body_chest_cm, body_mesh=None):
        """The EXACT fit the deltas are baked against. Anything that builds a
        delta library must call this, so the two can never drift apart."""
        kin = G.deform_garment(self.binding, body_verts, body_faces)
        if garment_chest_cm is not None and body_chest_cm is not None:
            try:
                kin = G.apply_size_looseness(kin, self.binding, body_verts, body_faces, lbs_weights,
                                             garment_chest_cm, body_chest_cm, self.ref_verts)
            except ValueError:
                pass  # size tighter than body -> plain fit (matches grid)
        kin, _ = G.resolve_interpenetration(kin, body_verts, body_faces, margin=0.006, iters=3,
                                            body_mesh=body_mesh)
        return kin

    def drape(self, body_verts: np.ndarray, body_faces: np.ndarray, lbs_weights: np.ndarray,
              chest_cm: float, height_cm: float,
              garment_chest_cm: float, body_chest_cm: float,
              waist_cm: Optional[float] = None):
        """Return (draped_garment_verts, faces, uv). body_verts MUST be in the
        relaxed pose (whole-avatar-relaxed for the tee category). waist_cm only
        matters for a library with a belly axis."""
        # one collision mesh for both push-outs in this request (bit-identical)
        body_mesh = G.body_proximity_mesh(body_verts, body_faces)
        # 1) reproduce the EXACT kinematic fit the deltas were baked against
        kin = self.kinematic_fit(body_verts, body_faces, lbs_weights,
                                 garment_chest_cm, body_chest_cm, body_mesh=body_mesh)

        # 2) interpolate + apply the physics delta
        size_idx, build_frac, height_frac = self.grid_coords(chest_cm, height_cm, garment_chest_cm)
        belly_frac = self.belly_coord(chest_cm, waist_cm)
        draped = kin + self._interp_delta(size_idx, build_frac, height_frac, belly_frac)

        # 3) light cleanup for any interpolation-induced skin poke. 6 mm at the points
        # keeps the flat faces between them off the skin too
        draped, n_push = G.resolve_interpenetration(draped, body_verts, body_faces, margin=0.006,
                                                    iters=2, body_mesh=body_mesh)
        logger.info("Physics drape: size=%.0fcm build_frac=%.2f height_frac=%.2f belly_frac=%.2f, "
                    "%d verts pushed", self.size_axis[size_idx], build_frac, height_frac,
                    belly_frac, n_push)
        return draped, self.template_faces, self.uv


def tee_cuts() -> dict:
    """Installed cuts: {id: flat chest of each size, in cm}."""
    cuts = {}
    for cut in sorted(os.listdir(_CUTS_DIR)) if os.path.isdir(_CUTS_DIR) else []:
        path = os.path.join(_CUTS_DIR, cut, "delta_library.npz")
        if _CUT_ID.fullmatch(cut) and os.path.isfile(path):
            with np.load(path) as lib:
                cuts[cut] = [float(x) for x in lib["size_chest_cm"]] \
                    if "size_chest_cm" in lib.files else list(SIZE_CHEST_CM)
    return cuts


_DRAPERS = {}   # folder -> PhysicsDraper


def _other_gender(folder: str, gender: str) -> Optional[str]:
    own = os.path.join(folder, gender)
    return own if os.path.isfile(os.path.join(own, "delta_library.npz")) else None


def _draper_in(folder: str, gender: str = "male") -> PhysicsDraper:
    own = _other_gender(folder, gender)
    if (folder, own) not in _DRAPERS:
        _DRAPERS[folder, own] = PhysicsDraper(folder, own)
    return _DRAPERS[folder, own]


def get_draper(cut: Optional[str] = None, gender: str = "male") -> PhysicsDraper:
    """The draper for a product's cut, loaded once per process. No cut means the
    default. So does a cut that is missing or broken, with an error in the log:
    the shopper still sees a shirt. A cut is baked on men; `<cut>/female` holds
    the same shirt baked on women, if there is one."""
    for wanted in (cut, DEFAULT_TEE_CUT):
        if not wanted:
            continue
        folder = os.path.join(_CUTS_DIR, wanted)
        if not _CUT_ID.fullmatch(wanted) or not os.path.isdir(folder):
            logger.error("Tee cut %r is not installed; using the default", wanted)
            continue
        try:
            return _draper_in(folder, gender)
        except Exception:
            logger.exception("Tee cut %r does not load; using the default", wanted)
    return _draper_in(_ASSET_DIR)


# ─────────────────────────────────────────────────────────────────────────────
# TROUSER CUTS: single products baked in CLO3D (models/garments/pants_cuts/<id>/)
# ─────────────────────────────────────────────────────────────────────────────
_PANTS_CUTS_DIR = os.path.join(os.path.dirname(_ASSET_DIR), "pants_cuts")


class PantsCutDraper:
    """One trouser product, baked over waist x height for each of its sizes.

    template.npz: verts, faces (welded garment); split, split_faces, uv (the same
    surface with its flat pattern as UV map, so points repeat along the seams).
    ref_body.npz: verts, faces. delta_library.npz: delta (size, waist, height, V, 3),
    size_waist_cm, build_waist_cm, height_cm, gender. fabric_<hex>.jpg: the cloth in
    one of the product's colours, laid out on that UV map. A colour without a
    picture is shown plain."""

    def __init__(self, folder: str, delta_dir: Optional[str] = None):
        tpl = np.load(os.path.join(folder, "template.npz"))
        self.template_verts = tpl["verts"].astype(np.float64)
        self.template_faces = tpl["faces"].astype(np.int64)
        self.split, self.split_faces = tpl["split"].astype(np.int64), tpl["split_faces"].astype(np.int64)
        self.uv = tpl["uv"].astype(np.float64)
        rb = np.load(os.path.join(folder, "ref_body.npz"))
        # the same trousers baked on the other gender only bring their own library
        lib = np.load(os.path.join(delta_dir or folder, "delta_library.npz"))
        self.delta = lib["delta"].astype(np.float32)
        self.size_axis, self.build_axis, self.height_axis = (
            [float(x) for x in lib[k]] for k in ("size_waist_cm", "build_waist_cm", "height_cm"))
        self.gender = str(lib["gender"])
        want = (len(self.size_axis), len(self.build_axis), len(self.height_axis), len(self.template_verts), 3)
        if self.delta.shape != want:
            raise ValueError(f"delta shape {self.delta.shape} does not match {want}")
        self.folder = folder
        self.pattern = _pattern_in(folder)
        self.ref_verts = rb["verts"].astype(np.float64)
        self.binding = G.bind_garment(self.template_verts, self.ref_verts,
                                      rb["faces"].astype(np.int64), "physics:" + os.path.abspath(folder))

    def kinematic_fit(self, body_verts, body_faces, body_mesh=None):
        """The fit the deltas are measured from. The library builder calls this too."""
        kin = G.deform_garment(self.binding, body_verts, body_faces)
        return G.resolve_interpenetration(kin, body_verts, body_faces, margin=0.006, iters=3,
                                          body_mesh=body_mesh)[0]

    def drape(self, body_verts, body_faces, body_waist_cm: float, height_cm: float,
              garment_waist_cm: float) -> np.ndarray:
        """Welded garment points. body_verts must be posed with pants_pose_hip_abduction_rad."""
        body_mesh = G.body_proximity_mesh(body_verts, body_faces)
        size = int(np.argmin([abs(garment_waist_cm - s) for s in self.size_axis]))
        b, h = _frac_index(self.build_axis, body_waist_cm), _frac_index(self.height_axis, height_cm)
        i, k = int(b), int(h)
        draped = self.kinematic_fit(body_verts, body_faces, body_mesh)
        for di, wb in ((0, 1 - (b - i)), (1, b - i)):
            for dk, wh in ((0, 1 - (h - k)), (1, h - k)):
                if wb * wh:
                    draped = draped + wb * wh * self.delta[size, i + di, k + dk]
        draped, n = G.resolve_interpenetration(draped, body_verts, body_faces, margin=0.005, iters=2,
                                               body_mesh=body_mesh)
        # a size far too big slides down: its hem rests on the floor, not under it
        draped[:, 1] = np.maximum(draped[:, 1], body_verts[:, 1].min())
        logger.info("Trouser cut drape: size=%.1fcm build=%.2f height=%.2f, %d verts pushed",
                    self.size_axis[size], b, h, n)
        return draped

    def fabric(self, color_hex: Optional[str]):
        """The cloth picture for a product colour, or None."""
        from PIL import Image
        name = (color_hex or "").lstrip("#").lower()
        path = os.path.join(self.folder, f"fabric_{name}.jpg")
        if not re.fullmatch(r"[0-9a-f]{6}", name) or not os.path.isfile(path):
            return None
        return Image.open(path)


_PANTS_CUTS = {}


def pants_cuts() -> dict:
    """Installed trouser cuts: {id: {"gender", "size_waist_cm"}}."""
    found = {}
    for cut in sorted(os.listdir(_PANTS_CUTS_DIR)) if os.path.isdir(_PANTS_CUTS_DIR) else []:
        path = os.path.join(_PANTS_CUTS_DIR, cut, "delta_library.npz")
        if _CUT_ID.fullmatch(cut) and os.path.isfile(path):
            with np.load(path) as lib:
                found[cut] = {"gender": str(lib["gender"]), "size_waist_cm": [float(x) for x in lib["size_waist_cm"]]}
    return found


def get_pants_cut(cut: Optional[str], gender: str) -> Optional[PantsCutDraper]:
    """The draper of a product's trouser cut, or None when it has no cut or the cut is
    missing or broken (logged). The caller then shows the general trousers.

    Anyone can try on anything: `<cut>/<gender>` holds the bakes on that gender's
    bodies. Without it the other gender's bakes are used, on this shopper's body."""
    if not cut:
        return None
    folder = os.path.join(_PANTS_CUTS_DIR, cut)
    if not _CUT_ID.fullmatch(cut) or not os.path.isdir(folder):
        logger.error("Trouser cut %r is not installed; using the general trousers", cut)
        return None
    own = _other_gender(folder, gender)
    try:
        if (cut, own) not in _PANTS_CUTS:
            _PANTS_CUTS[cut, own] = PantsCutDraper(folder, own)
        return _PANTS_CUTS[cut, own]
    except Exception:
        logger.exception("Trouser cut %r does not load; using the general trousers", cut)
        return None


# ─────────────────────────────────────────────────────────────────────────────
# PANTS
# ─────────────────────────────────────────────────────────────────────────────
# Pants are WAIST-keyed, not chest-keyed, and their pre-bake kinematic fit is a
# materially longer sequence than the tee's. Both differences are load-bearing:
# reproducing the tee's shorter fit under pants deltas was measured at 5.14mm
# mean / 13.22mm max error across 96.3% of vertices (see
# tools/drape_bake/phase4_correspondence_pants.py), i.e. larger than the
# interpolation error the library exists to deliver.

def _pants_asset_dir(gender: str) -> str:
    return os.path.join(
        os.path.dirname(os.path.dirname(__file__)), "models", "garments", f"pants_physics_{gender}")


# Grid axes — per-gender, MUST match tools/drape_bake/phase4_grid_pants.py (male)
# / phase4_grid_pants_female.py (female) exactly. Size labels/list shared since
# the catalog uses one flat-waist size scale across genders; build/height are
# gender-specific body distributions (see phase4_grid_pants_female.py for the
# female axis derivation — verified against solve_betas convergence, not
# carried over from male's beta values).
PANTS_SIZE_WAIST_CM = [38.0, 44.0, 50.0, 56.0, 62.0]    # garment flat waist
PANTS_SIZE_LABELS = ["S", "M", "L", "XL", "XXL"]

PANTS_BUILD_WAIST_CM = {
    "male":   [74.0, 86.0, 98.0, 110.0, 122.0],
    "female": [60.0, 74.0, 88.0, 102.0, 112.0],
}
PANTS_HEIGHT_CM = {
    "male":   [162.0, 169.0, 175.0, 181.0, 188.0],
    "female": [151.0, 158.0, 165.0, 172.0, 179.0],
}

# Pose (hip-abduction angle, degrees -> radians). Canonical source of truth
# for BOTH the offline bake grid (tools/drape_bake/phase4_grid_pants.py
# imports pants_pose_hip_abduction_rad from here) and the runtime -- they
# must never drift apart, since the runtime's kinematic-fit re-poses the
# body before adding the interpolated delta, and that re-pose has to match
# whatever pose the delta was actually baked against.
#
# male: single angle everywhere (6.9deg), matches the grid.
#
# female: height-conditional. Diagnosed via LOG_PER_VERTEX on the female
# grid's failed nodes (crotch/inner-thigh oscillation on short bodies);
# widening to 8.0deg converges short-height bodies, confirmed build-index-
# independent (a build-4 node converged fine at 8.0deg while two other
# build-4 nodes did not -- see docs/known-issues.md "female grid" section
# for the full investigation). 168.5cm is the midpoint between the grid's
# 165cm (short, 8.0deg) and 172cm (standard, 6.9deg) nodes -- the natural
# continuous threshold for a runtime body that isn't sitting exactly on a
# grid node.
MALE_PANTS_POSE_DEG = 6.9
FEMALE_PANTS_POSE_SHORT_DEG = 8.0
FEMALE_PANTS_POSE_STANDARD_DEG = 6.9
FEMALE_PANTS_POSE_HEIGHT_THRESHOLD_CM = 168.5


def pants_pose_hip_abduction_rad(gender: str, height_cm: float) -> float:
    """The single source of truth for which hip-abduction angle to pose a
    pants body at -- offline bake and online runtime both call this, keyed
    on the body's actual height in cm (not a grid index), so it works for
    both a grid node's exact height and an arbitrary shopper's height."""
    deg = MALE_PANTS_POSE_DEG
    if gender == "female":
        deg = (FEMALE_PANTS_POSE_SHORT_DEG if height_cm < FEMALE_PANTS_POSE_HEIGHT_THRESHOLD_CM
               else FEMALE_PANTS_POSE_STANDARD_DEG)
    return math.radians(deg)

# Feature flag. "physics" enables the drape; anything else (or a missing/broken
# library, or a body outside the grid) falls back to the Tier-1 kinematic fit.
PANTS_DRAPE_MODE = os.environ.get("MANIKAN_PANTS_DRAPE", "off")


def _clamp_to_grid(value: float, nodes) -> Optional[float]:
    """Clamp a measurement onto the grid, but only within ONE grid step of an
    edge; further out returns None so the caller falls back to Tier 1.

    A hard in/out test creates a visible cliff: at the grid edge a body gets a
    ~22mm physics correction and 0.1cm outside it gets none, so two near-
    identical shoppers see noticeably different garments. Clamping a small
    excursion applies the edge node's delta (mild extrapolation, the same thing
    the tee's runtime already does); refusing a large one avoids pretending we
    have data for a body far outside the baked range.
    """
    lo, hi = nodes[0], nodes[-1]
    if lo <= value <= hi:
        return value
    if value < lo:
        return lo if (lo - value) <= (nodes[1] - nodes[0]) else None
    return hi if (value - hi) <= (nodes[-1] - nodes[-2]) else None


class PantsPhysicsDraper:
    """Pants delta-library draper. Reproduces run_pilot_batch.kinematic_fit()
    exactly, then adds the interpolated physics delta."""

    def __init__(self, model, gender: str = "male", asset_dir: Optional[str] = None):
        tpl = G.load_pants_template(gender)
        self.template_verts = np.asarray(tpl["vertices"], dtype=np.float64)
        self.template_faces = np.asarray(tpl["faces"], dtype=np.int64)
        self.uv = tpl.get("uv")
        self.gender = gender
        self.build_axis = PANTS_BUILD_WAIST_CM[gender]
        self.height_axis = PANTS_HEIGHT_CM[gender]
        if asset_dir is None:
            asset_dir = _pants_asset_dir(gender)

        lib = np.load(os.path.join(asset_dir, "delta_library.npz"), allow_pickle=True)
        self.delta = lib["delta"].astype(np.float32)          # (5,5,5,V,3)
        # Provenance: which grid nodes are neighbour-fills rather than real
        # bakes. The filled VALUES are already in `delta` (single-pass fill, no
        # cascade) -- this mask exists so a body landing on one is logged
        # explicitly rather than silently, per the runtime requirement.
        self.filled = lib["filled"] if "filled" in lib.files else np.zeros((5, 5, 5), bool)
        if self.delta.shape[3] != len(self.template_verts):
            raise ValueError(
                f"pants delta/template vertex mismatch: {self.delta.shape[3]} vs {len(self.template_verts)}")

        self.ref_verts = G.get_reference_body(model, gender)
        self.binding = None   # bound lazily against the first body's face array
        logger.info("PantsPhysicsDraper ready: template=%d verts, delta lib %s, %d filled nodes",
                    len(self.template_verts), tuple(self.delta.shape), int(self.filled.sum()))

    def grid_coords(self, body_waist_cm: float, height_cm: float, garment_waist_cm: float):
        """(size_idx discrete, build_frac, height_frac). Size selects an exact
        slab -- a shopper picks a catalog size, so it is never interpolated
        across, matching the tee's proven behaviour."""
        size_idx = int(np.argmin([abs(garment_waist_cm - s) for s in PANTS_SIZE_WAIST_CM]))
        return size_idx, _frac_index(self.build_axis, body_waist_cm), \
            _frac_index(self.height_axis, height_cm)

    def _interp_delta(self, size_idx, build_frac, height_frac):
        """Bilinear over build x height within the selected size slab. Also
        returns the list of contributing grid nodes that were neighbour-filled."""
        i0, k0 = int(np.floor(build_frac)), int(np.floor(height_frac))
        fb, fh = build_frac - i0, height_frac - k0
        acc = np.zeros_like(self.delta[0, 0, 0])
        touched_fills = []
        for di, wb in ((0, 1 - fb), (1, fb)):
            for dk, wh in ((0, 1 - fh), (1, fh)):
                w = wb * wh
                if not w:
                    continue
                bi, hi = min(i0 + di, 4), min(k0 + dk, 4)
                acc += w * self.delta[size_idx, bi, hi]
                if self.filled[size_idx, bi, hi]:
                    touched_fills.append(f"g{size_idx}{bi}{hi}(w={w:.2f})")
        return acc, touched_fills

    def kinematic_fit(self, body_verts, body_faces, lbs_weights,
                      garment_waist_cm, body_waist_cm, body_mesh=None):
        """EXACTLY run_pilot_batch.kinematic_fit(). Any divergence here silently
        invalidates every delta in the library -- do not reorder these steps.

        `body_mesh` is a pure performance hint: the same collision mesh (and
        therefore the same AABB tree) reused across all three push-out calls
        instead of rebuilt each time. Output is bit-identical either way."""
        if self.binding is None:
            self.binding = G.bind_garment(
                self.template_verts, self.ref_verts, body_faces, f"pants_physics_{self.gender}")
        if body_mesh is None:
            body_mesh = G.body_proximity_mesh(body_verts, body_faces)
        g = G.deform_garment(self.binding, body_verts, body_faces)
        if garment_waist_cm is not None and body_waist_cm is not None:
            try:
                g = G.apply_pants_looseness(g, self.binding, body_verts, body_faces,
                                            lbs_weights, garment_waist_cm, body_waist_cm)
            except ValueError:
                pass   # TOO_SMALL -> plain fit, matching the grid's own behaviour
        g, _ = G.resolve_interpenetration(g, body_verts, body_faces, margin=0.006, iters=3,
                                          body_mesh=body_mesh)
        g = G.smooth_garment(g, self.template_faces)
        g, _ = G.resolve_interpenetration(g, body_verts, body_faces, margin=0.012, iters=3,
                                          body_mesh=body_mesh)
        g = G.clamp_garment_curvature(g, self.template_faces)
        g, _ = G.resolve_interpenetration(g, body_verts, body_faces, margin=0.012, iters=3,
                                          body_mesh=body_mesh)
        return g

    def drape(self, body_verts, body_faces, lbs_weights,
              body_waist_cm: float, height_cm: float,
              garment_waist_cm: float):
        """Returns (draped_verts, faces, uv, info). body_verts MUST be posed with
        pants_pose_hip_abduction_rad(self.gender, height_cm) -- that is the
        pose the grid was baked in at this body's height (gender/height-
        conditional for female). Returns None if the body falls outside the
        grid, so the caller can fall back to Tier 1."""
        waist_g = _clamp_to_grid(body_waist_cm, self.build_axis)
        height_g = _clamp_to_grid(height_cm, self.height_axis)
        if waist_g is None or height_g is None:
            logger.info("Pants drape declined: body too far outside grid "
                        "(waist=%.1f height=%.1f)", body_waist_cm, height_cm)
            return None
        if (waist_g, height_g) != (body_waist_cm, height_cm):
            logger.info("Pants drape: clamped to grid edge (waist %.1f->%.1f, height %.1f->%.1f)",
                        body_waist_cm, waist_g, height_cm, height_g)

        t0 = time.perf_counter()
        # One collision mesh for every push-out in this request (kinematic fit
        # does 3, the post-blend cleanup below 1) -- saves rebuilding the AABB
        # tree 3 extra times. Bit-identical output.
        body_mesh = G.body_proximity_mesh(body_verts, body_faces)
        kin = self.kinematic_fit(body_verts, body_faces, lbs_weights,
                                 garment_waist_cm, body_waist_cm, body_mesh=body_mesh)
        t_kin = time.perf_counter()

        # Delta lookup uses the CLAMPED body; the kinematic fit above used the
        # real one, so the garment still tracks the actual body and only the
        # physics correction comes from the nearest baked node.
        size_idx, build_frac, height_frac = self.grid_coords(
            waist_g, height_g, garment_waist_cm)
        delta, fills = self._interp_delta(size_idx, build_frac, height_frac)
        draped = kin + delta
        t_blend = time.perf_counter()

        draped, n_push = G.resolve_interpenetration(draped, body_verts, body_faces,
                                                    margin=0.004, iters=2,
                                                    body_mesh=body_mesh)
        info = {
            "size": PANTS_SIZE_LABELS[size_idx],
            "build_frac": round(build_frac, 3),
            "height_frac": round(height_frac, 3),
            "n_pushed": int(n_push),
            "filled_nodes_used": fills,
            "ms_kinematic": round((t_kin - t0) * 1000, 2),
            "ms_delta_blend": round((t_blend - t_kin) * 1000, 2),
            "ms_total": round((time.perf_counter() - t0) * 1000, 2),
        }
        if fills:
            # Explicit, never silent: this body's drape drew on neighbour-filled
            # grid nodes rather than real bakes.
            logger.info("Pants drape used neighbour-filled grid nodes: %s", ", ".join(fills))
        logger.info("Pants drape: size=%s build_frac=%.2f height_frac=%.2f, %d pushed, "
                    "blend=%.2fms total=%.2fms",
                    info["size"], build_frac, height_frac, n_push,
                    info["ms_delta_blend"], info["ms_total"])
        return draped, self.template_faces, self.uv, info


_PANTS_DRAPER = {}

def get_pants_draper(model, gender: str = "male"):
    """Process-wide per-gender singleton. Returns None if the drape is disabled
    by flag or the asset is missing/unloadable -- caller falls back to Tier 1."""
    if PANTS_DRAPE_MODE != "physics":
        return None
    if gender not in _PANTS_DRAPER:
        try:
            _PANTS_DRAPER[gender] = PantsPhysicsDraper(model, gender)
        except Exception as e:
            logger.warning("Pants physics drape unavailable (%s) -- falling back to Tier 1", e)
            _PANTS_DRAPER[gender] = None
    return _PANTS_DRAPER[gender]
