// Brings the Topset server's database up to this build's schema. Runs in the server's build
// (`npm run vercel-build`), before the new code goes live — one build at a time, so two
// servers never race to change the database.
import path from "node:path";
import { cloudClient, migrateRemote } from "../src/lib/cloud";

// Vercel builds previews too. Only a production build may change the live database; a preview
// migrates only when its environment opts in with MIGRATE_PREVIEW_DB=1, which is set on Vercel's
// Preview environment next to the staging database's credentials (docs/testing.md).
const env = process.env.VERCEL_ENV;
if (env && env !== "production" && process.env.MIGRATE_PREVIEW_DB !== "1") {
  console.log(`VERCEL_ENV=${env}: skipping the Turso migration (set MIGRATE_PREVIEW_DB=1 for a staging database).`);
  process.exit(0);
}

if (!process.env.TURSO_DATABASE_URL) {
  console.log("No TURSO_DATABASE_URL: nothing to migrate.");
  process.exit(0);
}

const client = cloudClient();
migrateRemote(client, path.join("prisma", "migrations"))
  .then(async (applied) => {
    console.log(applied.length ? `Migrated: ${applied.join(", ")}` : "Database is up to date.");
    client.close();
    // Staging only: fake data so a preview has something to show (never on production).
    if (env === "preview") {
      const { prisma } = await import("../src/lib/prisma");
      const { seedStaging } = await import("../prisma/seed-staging");
      console.log(await seedStaging(prisma));
      await prisma.$disconnect();
    }
  })
  .catch((error) => {
    console.error(error);
    process.exit(1);
  });
