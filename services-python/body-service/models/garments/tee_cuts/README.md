# Baked cuts for single products

One folder per cut. The folder's name is the cut's id: lower case letters, digits
and dashes. The store sends it as `garment_cut` for products that have one
(`Product.garmentCut`, set by an admin). Products without a cut use the general
library in `../tshirt_physics`.

Each folder holds `template.npz`, `ref_body.npz` and `delta_library.npz`, in the
form `PhysicsDraper` in `app/physics_drape.py` describes. To add a cut, add its
folder and restart the service. `GET /garment-cuts` lists what is installed.
