-- When a coach accepted the terms and the data processing agreement, and which version.
-- Server-only, like the password: sync never carries them.
ALTER TABLE "Coach" ADD COLUMN "termsAcceptedAt" DATETIME;
ALTER TABLE "Coach" ADD COLUMN "termsVersion" INTEGER;
