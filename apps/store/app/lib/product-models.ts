// 3D models shown on the product page, by baked cut and garment colour.
// Every GLB is self-contained; a material may name a sharper colour picture in its
// "hd" extra (next to the GLB), which the viewer loads only when a shopper zooms in.
const FOLDER = "/models/products/";

const MODELS: Record<string, Record<string, string>> = {
  "barrel-jeans": {
    "#1e3557": "barrel-jeans-indigo",
    "#26292c": "barrel-jeans-black",
    "#5f86ab": "barrel-jeans-light",
    "#c4bda5": "barrel-jeans-ecru",
    "#4f3626": "barrel-jeans-mocha",
  },
  "relaxed-tee": {
    "#1f2639": "relaxed-tee-navy",
    "#e8e0d3": "relaxed-tee-cream",
    "#333a2a": "relaxed-tee-green",
    "#1c1c1c": "relaxed-tee-black",
    "#561c29": "relaxed-tee-burgundy",
    "#4c4c4e": "relaxed-tee-gray",
  },
};

/** The product's own 3D model, or null when only photos exist for this cut and colour. */
export function productModelUrl(product: {
  garmentCut?: string | null;
  garmentColorHex?: string | null;
}): string | null {
  const name = MODELS[product.garmentCut ?? ""]?.[(product.garmentColorHex ?? "").toLowerCase()];
  return name ? `${FOLDER}${name}.glb` : null;
}
