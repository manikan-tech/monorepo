// The cuts baked for single products. They live in the body service
// (models/garments/tee_cuts/ and pants_cuts/), so it is the one place that knows which exist.
// Only admins see or assign them: a cut is one client's own design.

const BODY_SERVICE_URL = process.env.BODY_SERVICE_URL || "http://localhost:8001";
const BODY_SERVICE_KEY = process.env.BODY_SERVICE_KEY || "";

export type GarmentCut = {
  id: string;
  /** Flat chest of each baked size, in cm. */
  size_chest_cm: number[];
};

export type TrouserCut = {
  id: string;
  /** The bodies it was baked on: it is only shown on this gender. */
  gender: "female" | "male";
  /** Flat waist of each baked size, in cm. */
  size_waist_cm: number[];
};

export type InstalledCuts = { tshirt: GarmentCut[]; pants: TrouserCut[] };

/** Installed cuts per category, or null when the body service cannot be reached. */
export async function fetchCuts(): Promise<InstalledCuts | null> {
  try {
    const res = await fetch(`${BODY_SERVICE_URL}/garment-cuts`, {
      headers: { "X-Manikan-Internal-Key": BODY_SERVICE_KEY },
      cache: "no-store",
      signal: AbortSignal.timeout(5000),
    });
    if (!res.ok) return null;
    const data = (await res.json()) as Partial<InstalledCuts>;
    return { tshirt: data.tshirt ?? [], pants: data.pants ?? [] };
  } catch (error) {
    console.error("Could not list garment cuts:", error);
    return null;
  }
}

/** Sizes of a product that the cut was not baked for. The body service shows the
 *  baked size with the nearest flat chest (t-shirts) or waist (trousers), so these
 *  would look wrong. */
export function sizesOutsideCut(
  cut: GarmentCut | TrouserCut,
  variants: { sizeLabel: string; garmentChestCm: number | null; garmentWaistCm: number | null }[],
  toleranceCm = 1
): string[] {
  const isTee = "size_chest_cm" in cut;
  const baked = isTee ? cut.size_chest_cm : cut.size_waist_cm;
  return variants
    .filter((v) => {
      const flat = isTee ? v.garmentChestCm : v.garmentWaistCm;
      return flat === null || !baked.some((b) => Math.abs(b - flat) <= toleranceCm);
    })
    .map((v) => v.sizeLabel);
}
