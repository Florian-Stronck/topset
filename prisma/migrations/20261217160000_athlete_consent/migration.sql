-- The athlete's explicit consent to their health data being processed (GDPR Art. 9), given in
-- the athlete app before they use it. Withdrawing sets "deletedAt", like any other delete.
CREATE TABLE "AthleteConsent" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "athleteId" TEXT NOT NULL,
    "day" TEXT NOT NULL,
    "version" INTEGER NOT NULL,
    "guardian" BOOLEAN NOT NULL DEFAULT false,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL,
    "deletedAt" DATETIME,
    CONSTRAINT "AthleteConsent_athleteId_fkey" FOREIGN KEY ("athleteId") REFERENCES "Athlete" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

-- CreateIndex
CREATE INDEX "AthleteConsent_athleteId_day_idx" ON "AthleteConsent"("athleteId", "day");
