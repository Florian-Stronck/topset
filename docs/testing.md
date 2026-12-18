# Testing without touching production

Three places code can run, from cheapest to closest-to-real. Only `master` reaches athletes.

| Where | Database | Use it for |
|---|---|---|
| Local: `npm run dev` | `dev.db` on this computer | Almost everything: coach screens, grid, settings, quick checks |
| Preview: push any branch | `psc-staging` on Turso | The hosted athlete app and coach phone app on a real phone, migrations |
| Production: merge to `master` | live Turso database | Athletes. Only after the preview looked right |

## 1. Local

```
npm run dev
```

Open http://localhost:3000. To try the athlete app on your phone, open the same port over
your LAN or Tailscale address (the computer's IP instead of localhost).

## 2. Preview (staging)

```
git switch -c my-change
git push -u origin my-change
```

Vercel builds every pushed branch except `master` and `claude/*` (vercel.json) and gives it
its own URL (`vercel ls`, or the link on the GitHub pull request).

- **Database:** previews use `psc-staging`, never the live one. The Turso variables on Vercel
  are split by environment: Production has the live database, Preview has staging.
- **Migrations:** `scripts/migrate-cloud.ts` migrates on a preview build only because
  `MIGRATE_PREVIEW_DB=1` is set for Preview. A new migration therefore runs on staging first.
  Migrations must be additive: the old production code runs against the new schema until the
  merge deploys.
- **Sign-in:** previews sit behind Vercel Authentication. Sign in to Vercel once in the
  phone's browser and the preview links open.
- **Not on previews:** video uploads, check-in photos, push notifications and the hourly notification run.
  Their keys (R2, VAPID, CRON_SECRET) are Production only, so a preview can't write to the
  live bucket or notify real athletes.
- **Staging data:** a preview build fills an empty staging database with fake data
  (`prisma/seed-staging.ts`): coach `coach`, password `12345678`, four athletes on a 6-week
  program with 3 weeks logged, weigh-ins, chat and an injury. To start over, empty the
  staging database in the Turso dashboard and redeploy the preview.

### The three apps on staging

| App | Where |
|---|---|
| Coach, phone / web | `https://psc-git-<branch>-pcs25.vercel.app/a/coach`, sign in `coach` / `12345678` |
| Athlete, phone | `/a/<token>`: open an athlete in the coach app and use their link |
| Coach, desktop | `npm run desktop:staging` (below) |

### Desktop test copy

```
npm run desktop:staging            # the current branch's preview
npm run desktop:staging my-branch  # another branch
npm run desktop:staging -- --no-build   # skip the build, reuse the last one
```

Builds this checkout (uncommitted changes included) and opens Electron with its own database
and profile in `.staging/` (git-ignored). The real Topset and its data in %APPDATA% are never
touched, and both can run at once. Sign in under Settings → Account with the preview address
the script prints and `coach` / `12345678`; the staging data comes down on the first sync.

The desktop sync gets past Vercel Authentication with the project's *Protection Bypass for
Automation* secret, saved in `.staging/bypass` (Vercel → psc → Settings → Deployment
Protection). Delete `.staging/` to start the test copy from scratch.

Launch it from your own terminal or the Start menu's PowerShell, not from inside another app.

## 3. Production

Open a pull request from the branch, check the preview on it, then merge. The merge to
`master` builds production, which migrates the live database first and then goes live.

If something slips through: Vercel → Deployments → previous production deployment →
Promote (or `vercel rollback`). A rollback does not undo a migration.
