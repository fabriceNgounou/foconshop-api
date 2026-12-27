-- Dossier livreur : seuls le nom, le téléphone et la signature sont exigés au départ.
ALTER TABLE "CourierProfile"
  ALTER COLUMN "birthDate" DROP NOT NULL,
  ALTER COLUMN "address" DROP NOT NULL,
  ALTER COLUMN "vehicle" DROP NOT NULL,
  ALTER COLUMN "emergencyName" DROP NOT NULL,
  ALTER COLUMN "emergencyPhone" DROP NOT NULL,
  ALTER COLUMN "idType" DROP NOT NULL,
  ALTER COLUMN "idNumber" DROP NOT NULL,
  ALTER COLUMN "idUrl" DROP NOT NULL,
  ALTER COLUMN "photoUrl" DROP NOT NULL,
  ADD COLUMN "askedAt" TIMESTAMP(3),
  ADD COLUMN "askedBy" TEXT,
  ADD COLUMN "askedNote" TEXT;

-- Prix convenu le jour même, photo du lieu et envoi du code au client.
ALTER TABLE "Delivery"
  ALTER COLUMN "pay" DROP NOT NULL,
  ADD COLUMN "codeSentAt" TIMESTAMP(3),
  ADD COLUMN "placePhotoUrl" TEXT;

-- Une position par étape : la dernière remplace la précédente.
CREATE TABLE "DeliveryPoint" (
  "id" SERIAL NOT NULL,
  "deliveryId" INTEGER NOT NULL,
  "step" TEXT NOT NULL,
  "lat" DOUBLE PRECISION NOT NULL,
  "lng" DOUBLE PRECISION NOT NULL,
  "accuracy" DOUBLE PRECISION,
  "at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "DeliveryPoint_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "DeliveryPoint_deliveryId_step_key" ON "DeliveryPoint"("deliveryId", "step");
ALTER TABLE "DeliveryPoint" ADD CONSTRAINT "DeliveryPoint_deliveryId_fkey" FOREIGN KEY ("deliveryId") REFERENCES "Delivery"("id") ON DELETE CASCADE ON UPDATE CASCADE;
