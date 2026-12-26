import { PrismaClient } from "@prisma/client";
import { seededCatalogImageUrl } from "./catalog-assets";

// ─── Manikan demo T-shirts ──────────────────────────────────────────────
// Try-on-enabled demo products for the embeddable widget. These MIRROR the
// widget's static fixture (apps/widget/src/data/products.js) 1:1 — the widget
// uses its fixture for display, while these rows are the DB source of truth
// the /api/tryon proxy reads garment data from. Keep both in sync.
//
// Stable string ids (tshirt-001…006) match the widget fixture so the widget
// can pass a real product id straight through to the proxy.
//
// ─── CATALOG STRATEGY ───────────────────────────────────────────────────
// MVP (now): Option A — catalog is populated manually (CSV seed + this demo
//   seed). The /api/tryon proxy strictly reads garment data from Prisma as the
//   single source of truth.
// Enterprise (future): Option C — Shopify/WooCommerce webhook sync keeps the
//   catalog fresh automatically; Option D — lazy pull-and-cache for custom
//   stores. Both must solve the "Garment Gap": flat garment tech-pack
//   measurements (sleeve/shoulder/length) usually aren't exposed on a
//   storefront, so they need a spec-sheet importer or a size-chart-derived
//   estimator. See docs/enterprise-roadmap.md § Catalog.

interface DemoTshirtSize {
    chest: number;    // flat garment chest width (cm)
    length: number;   // garment body length (cm)
    sleeve: number;   // garment sleeve length (cm)
    shoulder: number; // garment shoulder width (cm)
    bodyChest: number; // the shopper's chest this size is made for (cm round)
}

interface DemoTshirt {
    id: string;
    name: string;
    description: string;
    priceEgp: number;
    images: string[];
    colorName: string;
    colorHex: string;
    styleCode: string;
    sizes: Record<string, DemoTshirtSize>;
}

// Studio pictures of the shirt, rendered from its CLO3D drape. The front view comes
// first: it is the shop card, and the picture the 2D try-on reads.
const VIEWS = ["front", "hero", "back", "q1", "neck", "hem"];
const pictures = (color: string) => VIEWS.map((v) => seededCatalogImageUrl(`relaxed-tee-${color}-${v}.jpg`));

// All six are the same shirt, the CLO3D cut "relaxed-tee" baked into body-service,
// in different colours. These are its pattern measurements: the size a shopper
// picks is matched to a baked size by its chest width, so keep them equal.
// bodyChest follows the European men's letter sizes (EN 13402-3: S 86-94, M 94-102,
// L 102-110, XL 110-118, XXL 118-129) in equal 8 cm steps, the middle of S to XL.
// It leaves 14 cm of ease, a relaxed fit.
const RELAXED_TEE = "relaxed-tee";
const RELAXED_TEE_SIZES: Record<string, DemoTshirtSize> = {
    S:   { chest: 52, length: 74, sleeve: 19, shoulder: 45.5, bodyChest: 90 },
    M:   { chest: 56, length: 76, sleeve: 20, shoulder: 47.5, bodyChest: 98 },
    L:   { chest: 60, length: 78, sleeve: 21, shoulder: 50, bodyChest: 106 },
    XL:  { chest: 64, length: 80, sleeve: 22, shoulder: 52.5, bodyChest: 114 },
    XXL: { chest: 68, length: 82, sleeve: 23, shoulder: 55, bodyChest: 122 },
};

// colorHex is the fabric colour, the same in the pictures and in the 3D try-on.
export const DEMO_TSHIRTS: DemoTshirt[] = [
    {
        id: "tshirt-001",
        name: "Essential Cotton Crew",
        description: "Premium 100% organic cotton crew-neck tee. Soft, breathable fabric with a relaxed modern fit. Pre-shrunk and garment-dyed for a lived-in feel from day one.",
        priceEgp: 749.75,
        images: pictures("navy"),
        colorName: "Midnight Navy",
        colorHex: "#1f2639",
        styleCode: "MNK-TEE-01",
        sizes: RELAXED_TEE_SIZES,
    },
    {
        id: "tshirt-002",
        name: "Heritage Organic Tee",
        description: "Clean lines and a timeless silhouette in organic cotton. Ribbed collar, double-stitched hems, and a slightly oversized fit that drapes beautifully.",
        priceEgp: 874.75,
        images: pictures("cream"),
        colorName: "Vintage Cream",
        colorHex: "#e8e0d3",
        styleCode: "MNK-TEE-01",
        sizes: RELAXED_TEE_SIZES,
    },
    {
        id: "tshirt-003",
        name: "Explorer Rugged Tee",
        description: "Built for adventure. Heavy-weight cotton with reinforced shoulders. Perfect for layering or wearing solo on the trail.",
        priceEgp: 824.75,
        images: pictures("green"),
        colorName: "Forest Olive",
        colorHex: "#333a2a",
        styleCode: "MNK-TEE-01",
        sizes: RELAXED_TEE_SIZES,
    },
    {
        id: "tshirt-004",
        name: "Urban Stealth Tee",
        description: "The essential black tee, elevated. Made from ultra-soft ringspun cotton with a contemporary slim fit. Goes with everything.",
        priceEgp: 699.75,
        images: pictures("black"),
        colorName: "Jet Black",
        colorHex: "#1c1c1c",
        styleCode: "MNK-TEE-01",
        sizes: RELAXED_TEE_SIZES,
    },
    {
        id: "tshirt-005",
        name: "Artisan Dyed Crew",
        description: "Rich garment-dyed burgundy on heavyweight cotton. Each piece develops a unique patina over time. Boxy relaxed fit.",
        priceEgp: 924.75,
        images: pictures("burgundy"),
        colorName: "Deep Burgundy",
        colorHex: "#561c29",
        styleCode: "MNK-TEE-01",
        sizes: RELAXED_TEE_SIZES,
    },
    {
        id: "tshirt-006",
        name: "Metro Blend Tee",
        description: "Cotton-polyester blend for all-day comfort. Moisture-wicking, wrinkle-resistant, and perfect for commute-to-weekend transitions.",
        priceEgp: 799.75,
        images: pictures("gray"),
        colorName: "Heather Charcoal",
        colorHex: "#4c4c4e",
        styleCode: "MNK-TEE-01",
        sizes: RELAXED_TEE_SIZES,
    },
];

// Upsert the demo T-shirts + their variants. NON-DESTRUCTIVE to every other
// product: it only touches rows belonging to these stable t-shirt ids.
export async function seedDemoTshirts(
    prisma: PrismaClient,
    retailerId: string
): Promise<number> {
    for (const t of DEMO_TSHIRTS) {
        await prisma.product.upsert({
            where: { id: t.id },
            update: {
                garmentColorHex: t.colorHex,
                garmentCut: RELAXED_TEE,
                styleCode: t.styleCode,
                priceEgp: t.priceEgp,
                imageUrl: t.images[0]!,
                images: t.images,
                isActive: true,
            },
            create: {
                id: t.id,
                retailerId,
                productCode: t.id.toUpperCase(),
                name: t.name,
                slug: `manikan-${t.id}`,
                description: t.description,
                category: "tshirt",
                gender: "unisex",
                brand: "Manikan",
                fabric: "Cotton",
                styleCode: t.styleCode,
                priceEgp: t.priceEgp,
                imageUrl: t.images[0]!,
                images: t.images,
                garmentColorHex: t.colorHex,
                garmentCut: RELAXED_TEE,
                stock: Object.keys(t.sizes).length * 50,
                isActive: true,
            },
        });

        // Refresh this product's variants only (safe for all other products)
        await prisma.productVariant.deleteMany({ where: { productId: t.id } });
        await prisma.productVariant.createMany({
            data: Object.entries(t.sizes).map(([label, s]) => ({
                productId: t.id,
                sku: `${t.id.toUpperCase()}-${label}`,
                sizeLabel: label,
                stock: 50,
                chestCm: s.bodyChest,
                garmentChestCm: s.chest,
                garmentLengthCm: s.length,
                garmentSleeveCm: s.sleeve,
                garmentShoulderCm: s.shoulder,
            })),
        });
    }

    return DEMO_TSHIRTS.length;
}
