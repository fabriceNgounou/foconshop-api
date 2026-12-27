-- Facultatifs : jour et moment souhaités par le client, et son message.
ALTER TABLE "Order" ADD COLUMN "wishedDay" TEXT,
ADD COLUMN "wishedTime" TEXT,
ADD COLUMN "note" TEXT;
