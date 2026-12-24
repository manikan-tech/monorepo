import { NextRequest, NextResponse } from "next/server";
import { getAdminSession } from "../../../../../lib/admin-auth";
import { fetchTeeCuts, sizesOutsideCut } from "../../../../../lib/garment-cuts";
import { prisma } from "../../../../../lib/prisma";

// ─── PATCH /api/admin/products/[id]/garment-cut ───
// Body: { "garmentCut": "relaxed-tee" } or { "garmentCut": null } for the
// default shirt. Admin-only: retailers must not be able to put another client's
// design on their own product.
export async function PATCH(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const session = await getAdminSession();
    if (!session) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const { id } = await params;

    let body: { garmentCut?: unknown } | null;
    try {
      body = await request.json();
    } catch {
      return NextResponse.json({ error: "Invalid JSON" }, { status: 400 });
    }

    const garmentCut = body?.garmentCut;
    if (garmentCut !== null && (typeof garmentCut !== "string" || !garmentCut)) {
      return NextResponse.json(
        { error: "garmentCut must be a cut id or null" },
        { status: 400 }
      );
    }

    const product = await prisma.product.findUnique({
      where: { id },
      include: { variants: true },
    });
    if (!product) {
      return NextResponse.json({ error: "Product not found" }, { status: 404 });
    }

    let sizesOutside: string[] = [];
    if (garmentCut !== null) {
      if (product.category !== "tshirt") {
        return NextResponse.json(
          { error: "Only t-shirts can have their own cut" },
          { status: 400 }
        );
      }
      const cuts = await fetchTeeCuts();
      if (!cuts) {
        return NextResponse.json(
          { error: "The body service did not answer, so the cut could not be checked" },
          { status: 502 }
        );
      }
      const cut = cuts.find((c) => c.id === garmentCut);
      if (!cut) {
        return NextResponse.json(
          { error: `Cut "${garmentCut}" is not installed in the body service` },
          { status: 400 }
        );
      }
      sizesOutside = sizesOutsideCut(cut, product.variants);
    }

    await prisma.product.update({ where: { id }, data: { garmentCut } });

    return NextResponse.json({ productId: id, garmentCut, sizesOutsideCut: sizesOutside });
  } catch (error) {
    console.error("[admin/products/[id]/garment-cut]", error);
    return NextResponse.json({ error: "Internal server error" }, { status: 500 });
  }
}
