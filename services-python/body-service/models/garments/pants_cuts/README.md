# Baked trouser cuts for single products

One folder per cut, named like the ones in `../tee_cuts`. The store sends the
folder's name as `garment_cut` for trousers that have one (`Product.garmentCut`,
set by an admin). Trousers without a cut, or a shopper of the other gender, get
the general trousers.

`PantsCutDraper` in `app/physics_drape.py` describes the files. `fabric_<hex>.jpg`
is the cloth in one product colour (`Product.garmentColorHex`), drawn on the cut's
own flat pattern. A colour without a picture is shown plain. To add a cut, add its
folder and restart the service. `GET /garment-cuts` lists what is installed.
