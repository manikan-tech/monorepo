import { PrismaClient } from "@prisma/client";
import { seededCatalogImageUrl } from "./catalog-assets";

// The barrel jeans: one style, five washes, shown in 3D with their own cut
// ("barrel-jeans" in the body service, baked on women's bodies). Finished flat
// measurements come from the pattern, so each size matches its baked size.
// garmentColorHex also picks the cloth picture in the cut (fabric_<hex>.jpg).

const STYLE_CODE = "MNK-PNT-F04";
const CUT = "barrel-jeans";
const VIEWS = ["front", "hero", "back", "q1", "side", "detail", "pocket"];

// waist and hip flat, inseam and front rise (with waistband), in cm, then the
// body the size is made for, which is what the size assistant compares with
const SIZES = {
    XS: { waist: 32.75, hip: 50.9, inseam: 62.5, rise: 34.5, bodyWaist: 64, bodyHip: 90 },
    S: { waist: 35.75, hip: 53.9, inseam: 62.6, rise: 35.2, bodyWaist: 70, bodyHip: 96 },
    M: { waist: 39.25, hip: 57.4, inseam: 62.7, rise: 35.9, bodyWaist: 77, bodyHip: 102 },
    L: { waist: 42.75, hip: 60.65, inseam: 62.8, rise: 36.6, bodyWaist: 84, bodyHip: 108 },
    XL: { waist: 46.75, hip: 64.4, inseam: 62.9, rise: 37.4, bodyWaist: 92, bodyHip: 116 },
};

const COLORS = [
    { id: "pants-f014", wash: "mocha", name: "Mocha", hex: "#4f3626", line: "Overdyed in deep mocha brown with gold stitching." },
    { id: "pants-f013", wash: "ecru", name: "Ecru", hex: "#c4bda5", line: "Undyed ecru denim with contrast gold stitching." },
    { id: "pants-f012", wash: "light", name: "Light Blue", hex: "#5f86ab", line: "A soft, light blue wash with faded thighs and knees." },
    { id: "pants-f011", wash: "black", name: "Washed Black", hex: "#26292c", line: "Black denim, washed to charcoal at the thighs and knees." },
    { id: "pants-f010", wash: "indigo", name: "Dark Indigo", hex: "#1e3557", line: "Dark indigo with hand-brushed fading at the thighs and knees." },
];

const DESCRIPTION =
    "High-waisted jeans with a full barrel leg: wide through the hip and thigh, shaped by curved seams above and below the knee, and drawn in at the ankle. Five pockets, a pointed back yoke, double gold topstitching and copper hardware.";

/** Upsert the five washes and their sizes. Only these product ids are touched. */
export async function seedBarrelJeans(prisma: PrismaClient, retailerId: string): Promise<number> {
    for (const c of COLORS) {
        const images = VIEWS.map((v) => seededCatalogImageUrl(`barrel-jeans-${c.wash}-${v}.jpg`));
        const data = {
            name: "Curved-Knee Barrel Jeans",
            description: `${DESCRIPTION} ${c.line}`,
            category: "pants",
            gender: "women",
            brand: "Manikan",
            fabric: "Cotton denim",
            styleCode: STYLE_CODE,
            priceEgp: 1899.75,
            // The front view is also the picture the 2D try-on reads.
            imageUrl: images[0]!,
            images,
            garmentColorHex: c.hex,
            garmentCut: CUT,
            isActive: true,
        };
        await prisma.product.upsert({
            where: { id: c.id },
            update: data,
            create: {
                ...data,
                id: c.id,
                retailerId,
                productCode: c.id.toUpperCase(),
                slug: `manikan-${c.id}`,
                stock: Object.keys(SIZES).length * 50,
            },
        });
        for (const [sizeLabel, s] of Object.entries(SIZES)) {
            const size = {
                waistCm: s.bodyWaist,
                hipCm: s.bodyHip,
                garmentWaistCm: s.waist,
                garmentHipCm: s.hip,
                garmentInseamCm: s.inseam,
                garmentRiseCm: s.rise,
            };
            const sku = `${c.id.toUpperCase()}-${sizeLabel}`;
            await prisma.productVariant.upsert({
                where: { sku },
                update: size,
                create: { ...size, productId: c.id, sku, sizeLabel, stock: 50 },
            });
        }
    }
    return COLORS.length;
}
