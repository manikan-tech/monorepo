# Baked trouser cuts for single products

One folder per cut, named like the ones in `../tee_cuts`. The store sends the
folder's name as `garment_cut` for trousers that have one (`Product.garmentCut`,
set by an admin). Trousers without a cut get the general trousers.

Anyone can try on any cut. The bakes in the folder are for one gender; a subfolder
`male` or `female` with its own `delta_library.npz` holds the bakes on the other.
Without that subfolder the first bakes are used on every body, which looks less real.

`PantsCutDraper` in `app/physics_drape.py` describes the files. `fabric_<hex>.jpg`
is the cloth in one product colour (`Product.garmentColorHex`), drawn on the cut's
own flat pattern. A colour without a picture is shown plain. To add a cut, add its
folder and restart the service. `GET /garment-cuts` lists what is installed.

`pattern.npz` holds the garment's flat pattern for the fit report (`app/fit.py`):
`rest`, the length in metres of every face's three edges in each size. Without it
the size chart is used and only the waist and hips, or the chest, are judged.
