-- Id of the cut baked for this product in the body service
-- (models/garments/tee_cuts/<id>). NULL = the default shirt, so every existing
-- product keeps working. Apply this before deploying the matching code: Prisma
-- reads every Product column, so queries fail while the column is missing.
ALTER TABLE "Product" ADD COLUMN IF NOT EXISTS "garmentCut" TEXT;
