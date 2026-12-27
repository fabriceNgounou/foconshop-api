-- Un client sans compte peut donner son avis : la commande livrée et le téléphone suffisent.
ALTER TABLE "Rating" ALTER COLUMN "userId" DROP NOT NULL;
ALTER TABLE "Review" ALTER COLUMN "userId" DROP NOT NULL;
ALTER TABLE "Review" ADD COLUMN "orderId" INTEGER, ADD COLUMN "authorName" TEXT, ADD COLUMN "value" INTEGER;
ALTER TABLE "Review" ADD CONSTRAINT "Review_orderId_fkey" FOREIGN KEY ("orderId") REFERENCES "Order"("id") ON DELETE CASCADE ON UPDATE CASCADE;
-- Un seul avis par article d'une commande.
CREATE UNIQUE INDEX "Rating_orderId_productId_key" ON "Rating"("orderId", "productId");
CREATE UNIQUE INDEX "Review_orderId_productId_key" ON "Review"("orderId", "productId");
CREATE INDEX "Rating_productId_idx" ON "Rating"("productId");
CREATE INDEX "Review_productId_idx" ON "Review"("productId");
