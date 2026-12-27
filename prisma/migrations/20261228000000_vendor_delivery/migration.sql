-- Livraison décidée par le vendeur, article par article.
ALTER TABLE "Product" ADD COLUMN "delivery" JSONB;

-- Jour et heures promis au client, et frais réglés d'avance.
ALTER TABLE "Order" ADD COLUMN "deliveryStart" TIMESTAMP(3),
ADD COLUMN "deliveryEnd" TIMESTAMP(3),
ADD COLUMN "prepayDelivery" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN "deliveryPaidAt" TIMESTAMP(3);
