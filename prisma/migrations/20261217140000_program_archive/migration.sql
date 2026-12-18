-- A program the coach is done with leaves the program lists but keeps everything: archiving
-- replaces deleting, which took the athlete's logged history with it.
ALTER TABLE "Program" ADD COLUMN "archivedAt" DATETIME;
