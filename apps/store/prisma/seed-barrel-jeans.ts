import "dotenv/config";
import { PrismaClient } from "@prisma/client";
import { PrismaPg } from "@prisma/adapter-pg";
import pg from "pg";
import { seedBarrelJeans } from "./demo-barrel-jeans";

// ─── Non-destructive barrel jeans seeder ─────────────────────────────────────
// Unlike the full seed.ts (which deleteMany()s the whole catalog), this only
// upserts the Manikan barrel jeans + their variants. Safe to run against the
// shared DB without wiping teammates' products/carts/orders.
//
// Run (after the migration has added the garment columns):
//   npx tsx prisma/seed-barrel-jeans.ts

const { Pool } = pg;

const connectionString = process.env.DATABASE_URL;
if (!connectionString) {
    throw new Error("DATABASE_URL environment variable is not set");
}

const pool = new Pool({ connectionString });
const adapter = new PrismaPg(pool);
const prisma = new PrismaClient({ adapter });

async function main() {
    console.log("Upserting Manikan barrel jeans (non-destructive)...");

    const retailer = await prisma.retailer.findUnique({
        where: { email: "retailer@manikan.com" },
    });
    if (!retailer) {
        throw new Error(
            "Default retailer (retailer@manikan.com) not found — run the full seed first."
        );
    }

    const count = await seedBarrelJeans(prisma, retailer.id);
    console.log(`Done — upserted ${count} barrel jeans (virtual try-on enabled).`);
}

main()
    .catch((e) => {
        console.error(e);
        process.exit(1);
    })
    .finally(async () => {
        await prisma.$disconnect();
    });
