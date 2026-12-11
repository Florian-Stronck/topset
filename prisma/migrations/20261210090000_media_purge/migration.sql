-- When storage may let go of a video or check-in photo: 30 days after a coach's desktop app
-- first saved its copy. Server-only; the bucket's own 90-day rule covers files never fetched.
ALTER TABLE "AthleteVideo" ADD COLUMN "purgeAt" DATETIME;
ALTER TABLE "CheckinPhoto" ADD COLUMN "purgeAt" DATETIME;
