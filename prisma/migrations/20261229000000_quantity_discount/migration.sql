-- Rabais à partir de plusieurs articles achetés ; 1 = promotion ordinaire
ALTER TABLE "Promotion" ADD COLUMN "minQuantity" INTEGER NOT NULL DEFAULT 1;
