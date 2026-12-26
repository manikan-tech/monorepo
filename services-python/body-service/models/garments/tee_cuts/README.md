# Baked cuts for single products

One folder per cut. The folder's name is the cut's id: lower case letters, digits
and dashes. The store sends it as `garment_cut` for products that have one
(`Product.garmentCut`, set by an admin). Products without a cut use the general
library in `../tshirt_physics`.

Each folder holds `template.npz`, `ref_body.npz` and `delta_library.npz`, in the
form `PhysicsDraper` in `app/physics_drape.py` describes. To add a cut, add its
folder and restart the service. `GET /garment-cuts` lists what is installed.

The bakes in a cut's folder are on men. `<cut>/female/delta_library.npz` holds the
same shirt baked on women; without it they get the men's bakes.

`pattern.npz` holds the garment's flat pattern for the fit report (`app/fit.py`):
`rest`, the length in metres of every face's three edges in each size. Without it
the size chart is used and only the waist and hips, or the chest, are judged.
