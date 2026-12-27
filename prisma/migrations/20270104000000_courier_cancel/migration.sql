-- Commande annulée par le livreur : sa raison, puis la décision de l'administrateur.
ALTER TABLE "Delivery" ADD COLUMN "cancelReason" TEXT, ADD COLUMN "payApproved" BOOLEAN, ADD COLUMN "payNote" TEXT;
