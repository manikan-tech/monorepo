/* ─────────────────────────────────────────────────────────────────────────
   Product Catalog — STATIC placeholder data.

   This is the ONLY module the widget's UI code talks to for product/size
   data (see App.jsx, ManikanWidget.jsx). It is intentionally static for
   now — when the Store's product API is ready, replace the bodies of
   getProducts()/getProductById() below with fetch() calls (e.g. to
   `${STORE_API_URL}/api/products`) and nothing else in the widget needs
   to change, since every caller already goes through this seam.

   The shape mirrors apps/store's Prisma Product + ProductVariant models
   (see apps/store/prisma/schema.prisma) closely enough that mapping a
   real API response onto it later should be mechanical:
     - id/name/price(Egp)/imageUrl/category  → Product
     - color_hex/color_name                  → Product (display-only)
     - sizes[label].chest_width_cm etc.       → ProductVariant (per size)
   ───────────────────────────────────────────────────────────────────────── */

export const PRODUCTS = [
  {
    id: 'tshirt-001',
    name: 'Essential Cotton Crew',
    description: 'Premium 100% organic cotton crew-neck tee. Soft, breathable fabric with a relaxed modern fit. Pre-shrunk and garment-dyed for a lived-in feel from day one.',
    price: 749.75,
    currency: 'EGP',
    category: 'T-Shirts',
    image: '/products/relaxed-tee-navy-front.jpg',
    color_name: 'Midnight Navy',
    color_hex: '#1f2639',
    sizes: {
      S:   { chest_width_cm: 52, body_chest_cm: 90, body_length_cm: 74, sleeve_length_cm: 19, shoulder_width_cm: 45.5 },
      M:   { chest_width_cm: 56, body_chest_cm: 98, body_length_cm: 76, sleeve_length_cm: 20, shoulder_width_cm: 47.5 },
      L:   { chest_width_cm: 60, body_chest_cm: 106, body_length_cm: 78, sleeve_length_cm: 21, shoulder_width_cm: 50 },
      XL:  { chest_width_cm: 64, body_chest_cm: 114, body_length_cm: 80, sleeve_length_cm: 22, shoulder_width_cm: 52.5 },
      XXL: { chest_width_cm: 68, body_chest_cm: 122, body_length_cm: 82, sleeve_length_cm: 23, shoulder_width_cm: 55 },
    },
  },
  {
    id: 'tshirt-002',
    name: 'Heritage Organic Tee',
    description: 'Clean lines and a timeless silhouette in organic cotton. Ribbed collar, double-stitched hems, and a slightly oversized fit that drapes beautifully.',
    price: 874.75,
    currency: 'EGP',
    category: 'T-Shirts',
    image: '/products/relaxed-tee-cream-front.jpg',
    color_name: 'Vintage Cream',
    color_hex: '#e8e0d3',
    sizes: {
      S:   { chest_width_cm: 52, body_chest_cm: 90, body_length_cm: 74, sleeve_length_cm: 19, shoulder_width_cm: 45.5 },
      M:   { chest_width_cm: 56, body_chest_cm: 98, body_length_cm: 76, sleeve_length_cm: 20, shoulder_width_cm: 47.5 },
      L:   { chest_width_cm: 60, body_chest_cm: 106, body_length_cm: 78, sleeve_length_cm: 21, shoulder_width_cm: 50 },
      XL:  { chest_width_cm: 64, body_chest_cm: 114, body_length_cm: 80, sleeve_length_cm: 22, shoulder_width_cm: 52.5 },
      XXL: { chest_width_cm: 68, body_chest_cm: 122, body_length_cm: 82, sleeve_length_cm: 23, shoulder_width_cm: 55 },
    },
  },
  {
    id: 'tshirt-003',
    name: 'Explorer Rugged Tee',
    description: 'Built for adventure. Heavy-weight cotton with reinforced shoulders. Perfect for layering or wearing solo on the trail.',
    price: 824.75,
    currency: 'EGP',
    category: 'T-Shirts',
    image: '/products/relaxed-tee-green-front.jpg',
    color_name: 'Forest Olive',
    color_hex: '#333a2a',
    sizes: {
      S:   { chest_width_cm: 52, body_chest_cm: 90, body_length_cm: 74, sleeve_length_cm: 19, shoulder_width_cm: 45.5 },
      M:   { chest_width_cm: 56, body_chest_cm: 98, body_length_cm: 76, sleeve_length_cm: 20, shoulder_width_cm: 47.5 },
      L:   { chest_width_cm: 60, body_chest_cm: 106, body_length_cm: 78, sleeve_length_cm: 21, shoulder_width_cm: 50 },
      XL:  { chest_width_cm: 64, body_chest_cm: 114, body_length_cm: 80, sleeve_length_cm: 22, shoulder_width_cm: 52.5 },
      XXL: { chest_width_cm: 68, body_chest_cm: 122, body_length_cm: 82, sleeve_length_cm: 23, shoulder_width_cm: 55 },
    },
  },
  {
    id: 'tshirt-004',
    name: 'Urban Stealth Tee',
    description: 'The essential black tee, elevated. Made from ultra-soft ringspun cotton with a contemporary slim fit. Goes with everything.',
    price: 699.75,
    currency: 'EGP',
    category: 'T-Shirts',
    image: '/products/relaxed-tee-black-front.jpg',
    color_name: 'Jet Black',
    color_hex: '#1c1c1c',
    sizes: {
      S:   { chest_width_cm: 52, body_chest_cm: 90, body_length_cm: 74, sleeve_length_cm: 19, shoulder_width_cm: 45.5 },
      M:   { chest_width_cm: 56, body_chest_cm: 98, body_length_cm: 76, sleeve_length_cm: 20, shoulder_width_cm: 47.5 },
      L:   { chest_width_cm: 60, body_chest_cm: 106, body_length_cm: 78, sleeve_length_cm: 21, shoulder_width_cm: 50 },
      XL:  { chest_width_cm: 64, body_chest_cm: 114, body_length_cm: 80, sleeve_length_cm: 22, shoulder_width_cm: 52.5 },
      XXL: { chest_width_cm: 68, body_chest_cm: 122, body_length_cm: 82, sleeve_length_cm: 23, shoulder_width_cm: 55 },
    },
  },
  {
    id: 'tshirt-005',
    name: 'Artisan Dyed Crew',
    description: 'Rich garment-dyed burgundy on heavyweight cotton. Each piece develops a unique patina over time. Boxy relaxed fit.',
    price: 924.75,
    currency: 'EGP',
    category: 'T-Shirts',
    image: '/products/relaxed-tee-burgundy-front.jpg',
    color_name: 'Deep Burgundy',
    color_hex: '#561c29',
    sizes: {
      S:   { chest_width_cm: 52, body_chest_cm: 90, body_length_cm: 74, sleeve_length_cm: 19, shoulder_width_cm: 45.5 },
      M:   { chest_width_cm: 56, body_chest_cm: 98, body_length_cm: 76, sleeve_length_cm: 20, shoulder_width_cm: 47.5 },
      L:   { chest_width_cm: 60, body_chest_cm: 106, body_length_cm: 78, sleeve_length_cm: 21, shoulder_width_cm: 50 },
      XL:  { chest_width_cm: 64, body_chest_cm: 114, body_length_cm: 80, sleeve_length_cm: 22, shoulder_width_cm: 52.5 },
      XXL: { chest_width_cm: 68, body_chest_cm: 122, body_length_cm: 82, sleeve_length_cm: 23, shoulder_width_cm: 55 },
    },
  },
  {
    id: 'tshirt-006',
    name: 'Metro Blend Tee',
    description: 'Cotton-polyester blend for all-day comfort. Moisture-wicking, wrinkle-resistant, and perfect for commute-to-weekend transitions.',
    price: 799.75,
    currency: 'EGP',
    category: 'T-Shirts',
    image: '/products/relaxed-tee-gray-front.jpg',
    color_name: 'Heather Charcoal',
    color_hex: '#4c4c4e',
    sizes: {
      S:   { chest_width_cm: 52, body_chest_cm: 90, body_length_cm: 74, sleeve_length_cm: 19, shoulder_width_cm: 45.5 },
      M:   { chest_width_cm: 56, body_chest_cm: 98, body_length_cm: 76, sleeve_length_cm: 20, shoulder_width_cm: 47.5 },
      L:   { chest_width_cm: 60, body_chest_cm: 106, body_length_cm: 78, sleeve_length_cm: 21, shoulder_width_cm: 50 },
      XL:  { chest_width_cm: 64, body_chest_cm: 114, body_length_cm: 80, sleeve_length_cm: 22, shoulder_width_cm: 52.5 },
      XXL: { chest_width_cm: 68, body_chest_cm: 122, body_length_cm: 82, sleeve_length_cm: 23, shoulder_width_cm: 55 },
    },
  },
  {
    id: 'pants-001',
    name: 'Straight-Leg Selvedge Denim',
    description: "Men's straight-leg selvedge denim, real garment photography, indigo wash.",
    price: 1649.75,
    currency: 'EGP',
    category: 'Pants',
    image: `${import.meta.env.VITE_STORE_API_URL || 'http://localhost:3000'}/products/pants-indigo.png`,
    color_name: 'Indigo',
    color_hex: '#2e4374',
    sizes: {
      S: { waist_width_cm: 38 }, M: { waist_width_cm: 44 }, L: { waist_width_cm: 50 },
      XL: { waist_width_cm: 56 }, XXL: { waist_width_cm: 62 },
    },
  },
  {
    id: 'pants-f001',
    name: 'Curved-Seam Barrel Trouser',
    description: "Women's curved-seam barrel trouser, real garment photography, olive.",
    price: 1549.75,
    currency: 'EGP',
    category: 'Pants',
    image: `${import.meta.env.VITE_STORE_API_URL || 'http://localhost:3000'}/products/pants-female-olive.png`,
    color_name: 'Olive',
    color_hex: '#6b5729',
    sizes: {
      S: { waist_width_cm: 38 }, M: { waist_width_cm: 44 }, L: { waist_width_cm: 50 },
      XL: { waist_width_cm: 56 }, XXL: { waist_width_cm: 62 },
    },
  },
]

export function getProducts() {
  return PRODUCTS
}

export function getProductById(id) {
  return PRODUCTS.find(p => p.id === id) || null
}
