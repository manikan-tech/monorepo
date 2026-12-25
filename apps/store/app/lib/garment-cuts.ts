// The cuts baked for single products. They live in the body service
// (models/garments/tee_cuts/), so it is the one place that knows which exist.
// Only admins see or assign them: a cut is one client's own design.

const BODY_SERVICE_URL = process.env.BODY_SERVICE_URL || "http://localhost:8001";
const BODY_SERVICE_KEY = process.env.BODY_SERVICE_KEY || "";

export type GarmentCut = {
  id: string;
  /** Flat chest of each baked size, in cm. */
  size_chest_cm: number[];
};

/** Installed t-shirt cuts, or null when the body service cannot be reached. */
export async function fetchTeeCuts(): Promise<GarmentCut[] | null> {
  try {
    const res = await fetch(`${BODY_SERVICE_URL}/garment-cuts`, {
      headers: { "X-Manikan-Internal-Key": BODY_SERVICE_KEY },
      cache: "no-store",
      signal: AbortSignal.timeout(5000),
    });
    if (!res.ok) return null;
    const data = (await res.json()) as { tshirt?: GarmentCut[] };
    return data.tshirt ?? [];
  } catch (error) {
    console.error("Could not list garment cuts:", error);
    return null;
  }
}

/** Sizes of a product that the cut was not baked for. The body service shows the
 *  baked size with the nearest flat chest, so these would look wrong. */
export function sizesOutsideCut(
  cut: GarmentCut,
  variants: { sizeLabel: string; garmentChestCm: number | null }[],
  toleranceCm = 1
): string[] {
  return variants
    .filter(
      (v) =>
        v.garmentChestCm === null ||
        !cut.size_chest_cm.some((c) => Math.abs(c - v.garmentChestCm!) <= toleranceCm)
    )
    .map((v) => v.sizeLabel);
}
