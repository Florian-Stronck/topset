-- Marks, notes and drawings on a coach's videos of an exercise. The video stays on the
-- coach's computer; "video" is its file name there.
CREATE TABLE "VideoNote" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "rowId" TEXT NOT NULL,
    "video" TEXT NOT NULL,
    "time" REAL NOT NULL,
    "text" TEXT NOT NULL DEFAULT '',
    "drawing" TEXT,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL,
    CONSTRAINT "VideoNote_rowId_fkey" FOREIGN KEY ("rowId") REFERENCES "ExerciseRow" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

-- CreateIndex
CREATE INDEX "VideoNote_rowId_idx" ON "VideoNote"("rowId");
