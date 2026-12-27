-- Informations du compte, toutes facultatives : quartier, sexe et tranche d'âge.
ALTER TABLE "User" ADD COLUMN "place" TEXT, ADD COLUMN "sex" TEXT, ADD COLUMN "ageRange" TEXT;
ALTER TABLE "PendingRegistration" ADD COLUMN "place" TEXT, ADD COLUMN "sex" TEXT, ADD COLUMN "ageRange" TEXT;
