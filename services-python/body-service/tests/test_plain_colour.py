"""A plain garment must reach the viewer in the colour of its product."""
import io

import numpy as np
import pytest
import trimesh

from app import garment as G
from app import layering
from app import main as M

HEX = "#1f2639"
VERTS = np.array([[0, 0, 0], [1, 0, 0], [0, 1, 0]], float)
FACES = np.array([[0, 1, 2]])
UV = VERTS[:, :2]


def colour(glb, node):
    mesh = trimesh.load(io.BytesIO(glb), file_type="glb").geometry[node]
    return mesh.visual.material.baseColorTexture.convert("RGB").getpixel((0, 0))


def test_single_garment():
    glb = G.build_dressed_glb(VERTS, FACES, VERTS, FACES, HEX, 1.0, garment_uv=UV)
    assert colour(glb, "garment") == (0x1F, 0x26, 0x39)


def test_layered_garment():
    layer = {"name": "tshirt", "verts": VERTS, "faces": FACES, "color_hex": HEX, "uv": UV}
    glb = layering.build_layered_glb(VERTS, FACES, [layer], 1.0)
    assert colour(glb, "tshirt") == (0x1F, 0x26, 0x39)


@pytest.mark.parametrize("category, loaded", [("tshirt", False), ("pants", True)])
def test_only_tees_skip_the_photo(monkeypatch, category, loaded):
    monkeypatch.setattr(M, "_load_product_texture", lambda url, colour: "photo")
    assert (M._garment_texture(category, "https://x/y.png", HEX) == "photo") is loaded
