# GDPR review (technical)


> **Update 2026-12-17:** all code items are done: C1 athlete consent screen (stored in `AthleteConsent`,
> withdrawable under Tools, parent's agreement under 16, shown to the coach), C2 tombstone purge, C3 full
> single-athlete delete, C4 per-athlete export, C5 note on local backups, C6 sign-in try purge, C7 EU
> jurisdiction in the setup guide, C11 `/privacy`, `/terms`, `/imprint` linked from the site and apps,
> D3 terms + DPA accepted at sign-up (stored on `Coach`), D13 MCP note. Drafts: `public/site/privacy.html`,
> `terms.html` (with DPA, sub-processors, security measures), `imprint.html`, and `docs/legal/`
> (records of processing, breach procedure, DPIA). **Left for you:** fill in the [placeholders], confirm
> the Turso region, move R2 to an EU-jurisdiction bucket, accept the providers' DPAs, and have a lawyer
> look over the texts. Topset is non-commercial for now: Vercel Hobby is fine, the imprint needs no
> business registration, and the DPA only matters once other coaches use the server.

Date: 2026-12-17. Branch: `audit-high-fixes`.

> This is a technical review of the code and docs, not legal advice. Have the legal documents checked by a lawyer or the CNPD's guidance before taking paying customers.

## Verdict

**Not GDPR-ready for outside coaches yet.** The technical base is good: EU compute region, no analytics or tracking, only functional cookies, hashed passwords and session tokens, short-lived signed media links, full account erasure including R2 files, media auto-purge. What is missing is mostly paperwork (no privacy notice, no imprint, no DPA, no sub-processor list, no records of processing) plus a few code gaps: nothing collects or records the athlete's explicit consent for health data, deleted rows stay on the server forever as tombstones, deleting one athlete leaves push subscriptions and R2 files behind, and there is no per-athlete data export.

Fine for the operator coaching their own athletes, with their consent. Not fine for onboarding other coaches (the case where Topset becomes a processor) until the "must fix" items below are done.

## Roles

| Data | Controller | Topset's role |
| --- | --- | --- |
| Athlete data on the server (plans, sets, bodyweight, nutrition, injuries, check-ins, photos, videos, chat, push subscriptions) | The coach | Processor (Art. 28) |
| Coach account data (username, name, password hash, sessions, sign-in IPs in `LoginAttempt`) | Topset (the operator) | Controller |
| Website visitors (topset.cc, hosting logs, video plays from `topset-media.stronck-portfolio.workers.dev`) | Topset | Controller |
| Desktop app data (`topset.db`, `topset-backups`, `topset-videos` on the coach's PC) | The coach | Not involved (stays on the coach's machine) |
| Athlete shared with a second coach (`AthleteShare`) | Owner coach; second coach likely a joint controller or recipient | Processor for both |

Health data (Art. 9) on the server: `Injury` (area, side, severity, note), `BodyweightLog`, `NutritionLog`, `CheckinAnswer` (sleep, pain, mood etc., whatever the coach asks), `CheckinPhoto` (often body/progress photos), `AthleteVideo`, and chat text.

## What is already good (verified)

- Vercel functions pinned to Dublin: `vercel.json` `"regions": ["dub1"]`.
- No analytics, no tracking scripts, no Google Fonts at runtime: `next/font/google` in `src/app/layout.tsx:2` self-hosts the fonts at build time. `public/site/index.html` loads nothing third-party except the tour videos, which are `preload="none"` (`public/site/index.html:108,206,246`), so Cloudflare sees the visitor only after they press play.
- Cookies are all strictly necessary/functional, so no consent banner is needed under ePrivacy Art. 5(3): `topset-athlete`, `topset-tz` (`src/components/athlete/RememberAthlete.tsx:15,31`), `topset-last`, `topset-last-athlete` (`src/components/Sidebar.tsx:194,198`), the i18n version cookie (`src/components/SettingsProvider.tsx:101`), the coach phone session cookie, httpOnly + secure (`src/app/a/coach/actions.ts:62-69`). They should still be listed in the privacy notice.
- Passwords hashed with salt (`src/lib/auth.ts:20`), session tokens stored only as a hash (`prisma/schema.prisma:71-80`), idle sessions dropped after 90 days (`src/lib/auth.ts:60-64`, run by the hourly cron `src/app/api/cron/notify/route.ts:34`).
- Athlete link token: 24 random bytes (`src/app/athletes/link-actions.ts:55`), revocable and replaceable (`link-actions.ts:56,64`); `Referrer-Policy: no-referrer` and HSTS set in `next.config.ts:42-57`.
- Sign-in rate limiting (`src/lib/coach-api.ts:55-88`).
- Media: phone uploads go straight to R2 with presigned links; read links last 6 h at most (`src/app/a/actions.ts:462,563`). Files are deleted 30 days after the coach's app downloaded them (`src/lib/storage.ts:137-157`, cron), and a 90-day bucket lifecycle rule is documented (`docs/cloud-setup.md`, section 6; configured in the Cloudflare dashboard, not checkable from code).
- Athlete can take back a video or photo, and the file is deleted from storage at once (`src/app/a/actions.ts:468-478,568`).
- Coach account erasure (`deleteCoach`, `src/lib/sync-server.ts:733-763`) deletes all owned athlete rows, push subscriptions, sessions, shares, plan logs, and the R2 objects.
- Push permission is asked only from a user action (`src/components/athlete/Notifications.tsx:106`), per kind, and can be turned off.
- Athlete databases and backups are gitignored (`.gitignore:40-44`); none are tracked.
- Server logs: no personal data logged except an athlete id on a failed daily notice (`src/lib/push.ts:398`) and a push status code. Fine.

## Code changes

| # | Issue | Where | Risk | What to change | Effort |
| --- | --- | --- | --- | --- | --- |
| C1 | No privacy information or consent step in the athlete app. Athletes enter health data and body photos without being told who sees it, where it is stored, or how long. Coaches have no way to show they got explicit consent (Art. 9(2)(a), Art. 7(1) "demonstrate"). No mention of privacy anywhere in `src/` (grep for privacy/consent finds nothing). | `src/app/a/[token]/…` first open; schema `Athlete` (`prisma/schema.prisma:93`) | High | On first open of an athlete link, show a short notice (coach = controller, Topset = processor, what is stored, retention, link to full notice) and an "I agree" button; store `consentAt` (and notice version) on `Athlete`, show it to the coach. Let the athlete withdraw (turns the link off / tells the coach). Through `t()` with DE/FR/LB. | M |
| C2 | Tombstones are kept forever with full content. "Deleting" a weigh-in, injury, check-in answer, message, nutrition day, video or photo only sets `deletedAt`; the weight, injury note, chat text etc. stay in Turso indefinitely. Nothing ever purges them. | `src/app/a/actions.ts:189-196` (bodyweight), `:603-610` (injury); `deletedAt` columns at `prisma/schema.prisma:166,269,436,460,554,578` and the others; no purge in `src/app/api/cron/notify/route.ts` | High | In the hourly/daily cron, hard-delete rows with `deletedAt` older than N days (e.g. 30, long enough for every desktop to sync). Or blank the content columns at delete time and keep only id + `deletedAt`. | S |
| C3 | Deleting a single athlete (desktop sync push with `Athlete` in `remove`) leaves data behind: `PushSubscription` rows (endpoint, keys, the old token; no FK and not in the orphan sweep), `PlanNotice`, and the R2 video/photo files (rows go via the orphan sweep, files are never deleted, so they stay until the 90-day bucket rule, if it was set). | `src/lib/sync-server.ts:508-515` and `:708-716` (sweep covers only `SCOPE` tables + shares); compare `deleteCoach` `:733-763` which handles all three | High | Before the removal statements, collect `storageKey`s of the removed athletes' `AthleteVideo`/`CheckinPhoto` and delete them after commit (same code as `deleteCoach`); add `DELETE FROM "PushSubscription"` / `"PlanNotice" WHERE "athleteId" NOT IN (SELECT "id" FROM "Athlete")` to the sweep. Add a test next to `delete-coach.test.ts`. | S |
| C4 | No per-athlete data export (access Art. 15, portability Art. 20). `/api/export` exports a program as a spreadsheet (`src/lib/export.ts`), not the athlete's bodyweight, injuries, check-ins, chat, sets. Backup is the whole DB. | `src/app/api/export/route.ts`, `src/lib/export.ts` | Med | Add "Export athlete data" (JSON or ZIP of JSON + media) in the desktop app per athlete, so the coach can answer a request in minutes. Palette command + DE/FR/LB. | M |
| C5 | Account deletion happens only on the server; the copy on the coach's desktop and in `topset-backups` stays (documented in `docs/cloud-setup.md` section 4). Same for deleting an athlete: local backups keep them. | `src/lib/sync-server.ts:733`; `src/lib/backup.ts` | Low | OK for a controller-held copy, but say so in the UI when deleting, and offer "also delete local backups" or a backup retention setting. | S |
| C6 | `LoginAttempt` keys hold the caller's IP (`ip:<ip>`, `login:<user>:<ip>`) and are only cleaned up when the same key is tried again; the `ip:` key is never cleared on success. IPs pile up forever. | `src/lib/coach-api.ts:55-58,77-88`; `prisma/schema.prisma:760-764` | Low | In the cron: `loginAttempt.deleteMany({ where: { lastAt: { lt: now - 15 min } } })`. One line. | XS |
| C7 | R2 bucket not pinned to the EU. The default endpoint is `https://<account>.r2.cloudflarestorage.com` (`src/lib/storage.ts:25`), not the EU jurisdiction endpoint; bucket location is whatever was picked in the dashboard (location hint only). Body photos are the most sensitive data you hold. | `src/lib/storage.ts:25`, `docs/cloud-setup.md` section 6 | Med | Create the bucket with the **EU jurisdiction** and set `TOPSET_VIDEO_ENDPOINT=https://<account>.eu.r2.cloudflarestorage.com` (already supported). Update the setup doc. | XS |
| C8 | Athlete link never expires and grants full read access to the athlete's health data; it is also in the URL path, so it ends up in Vercel request logs and browser history. | `prisma/schema.prisma` `Athlete.accessToken`; `src/app/athletes/link-actions.ts:55` | Low | Acceptable as designed (revocable, 192-bit). Mention in the athlete notice; optionally rotate on lost phone (already possible). Consider stripping the token from logs (Vercel log drains are off by default). | — |
| C9 | No admin/self-service way to list what the server holds for one coach (Art. 15 for the coach's own data) and no "download my account" in the coach UI. | `src/components/settings/account.tsx` | Low | The desktop already holds everything that synced; a "download my data" can reuse C4. | S |
| C10 | Push payloads carry a 140-char preview of the coach's note (`src/lib/push.ts:51-55`) through Google/Apple/Mozilla push services. Payload is encrypted by Web Push, metadata is not. | `src/lib/push.ts` | Low | Fine; list push services in the sub-processor/recipient section of the notice. Optionally a setting "hide message text in notifications". | XS |
| C11 | Website has no privacy notice or imprint link. | `public/site/index.html:240` (footer) | High (legal) | Add `/privacy` and `/imprint` pages and footer links; also link the privacy notice from the athlete app, coach phone app sign-in and the desktop Settings. | S |

## Documents and legal paperwork

| # | Issue | Where | Risk | What to change | Effort |
| --- | --- | --- | --- | --- | --- |
| D1 | No privacy notice at all (Art. 13/14) for coaches, athletes or website visitors. | `public/site/`, app | High | One notice with three parts: website (hosting logs, Cloudflare video host, no cookies/analytics), coach accounts (Topset as controller: account data, IPs for rate limiting, retention, rights, CNPD complaint), athlete app (Topset as processor on behalf of the coach; points to the coach as controller). Include cookie list and desktop auto-update check to GitHub (`electron/main.js:797`, `electron-builder.yml:87-90`). | M |
| D2 | No imprint / provider identification (e-commerce rules, Directive 2000/31/EC Art. 5 as implemented in Luxembourg). | website | High | Name, postal address, email, VAT/RCS number if any. | XS |
| D3 | No Data Processing Agreement (Art. 28) between Topset and coaches. Required before any other coach puts athlete data on your server. `docs/plans/launch-pricing.md:101-104` already lists it as TODO. | — | High | DPA template accepted at sign-up (terms + DPA), covering subject matter, Art. 9 data, instructions, confidentiality, Art. 32 measures, sub-processors with notice of changes, assistance with data subject requests, breach notice to the coach without undue delay, deletion at end (= `deleteCoach`), audits. Record acceptance (timestamp on `Coach`). | M |
| D4 | No sub-processor list with locations. | — | High | Vercel Inc. (compute dub1, but edge/logs global, US company), Turso / ChiselStrike (database; region chosen at creation, check it is EU, not verifiable in code), Cloudflare (R2 media + workers.dev site videos), Web Push services (Google FCM, Apple, Mozilla), GitHub (desktop updates, website links). Later: payment provider (Paddle), email. | S |
| D5 | International transfers (Chapter V): all providers are US companies. | — | Med | Check each is certified under the EU-US Data Privacy Framework and/or sign their DPA with SCCs; keep copies. Prefer EU regions everywhere (C7, Turso EU region). Note: Vercel Hobby is for non-commercial use (`docs/cloud-setup.md`), and you need a plan where Vercel's DPA applies. | S |
| D6 | Art. 9 basis: coaches need the athlete's explicit consent for health data (or another Art. 9(2) ground). Nothing tells coaches this. | — | High | In the DPA/terms and onboarding: coach is responsible for the athlete's explicit consent; provide the in-app consent from C1 as the tool. | S |
| D7 | Minors: athletes may be under 16 (Luxembourg digital age of consent is 16). Consent for a child's health data needs a parent. No age info is kept. | `prisma/schema.prisma` `Athlete` (no age field) | Med | Terms: coach must get parental consent for athletes under 16. Optional checkbox in C1 "I am 16 or older, or my parent agreed". | XS |
| D8 | No records of processing (Art. 30). The under-250-employees exemption does not apply because you process Art. 9 data regularly. | — | Med | Keep a short record for Topset as controller (accounts, website) and as processor (categories processed for coaches). Spreadsheet is enough. | S |
| D9 | No breach procedure (Art. 33/34). | — | Med | One page: how you detect (Vercel/Turso/R2 alerts), who to notify (coaches without undue delay as processor; CNPD within 72 h for your own controller data), a log of incidents. Rotate `TURSO_AUTH_TOKEN`, R2 keys, `TOPSET_CLOUD_KEY` steps. | S |
| D10 | DPIA (Art. 35): health data of athletes, incl. photos, possibly minors. Likely required on the CNPD list (large-scale is unclear for a small service, but Art. 9 + minors + new tech make it advisable). | — | Med | Short DPIA, reuse this review. | M |
| D11 | Retention policy not written down. Code: media 30/90 days, sessions 90 days idle, account data until deletion, tombstones forever (C2), Turso point-in-time backups (provider retention). | — | Med | Write it into the notice and DPA; fix C2 first. Mention that provider backups keep deleted data for their retention window. | XS |
| D12 | Shared athletes (`AthleteShare`): a second coach gets full access. The athlete is not told. | `prisma/schema.prisma:41-53` | Low | Terms: the owner coach must tell the athlete and have a basis; optionally show "also coached by X" in the athlete app. | XS |
| D13 | MCP server (`mcp/`) lets a coach feed athlete data to an LLM provider (Anthropic, US). Runs locally, coach's choice. | `mcp/README.md` | Low | Add a line in the README/docs that this sends athlete data to the LLM provider and is the coach's responsibility as controller. | XS |

## Must fix before onboarding other coaches (in order)

1. D1 + D2 + C11: privacy notice and imprint on topset.cc, linked from all apps.
2. D3 + D4 + D5: DPA for coaches, sub-processor list, provider DPAs/transfer basis, EU regions (C7).
3. C1 + D6 + D7: athlete notice and explicit-consent step, stored with a timestamp; parental consent rule for under-16s.
4. C2: purge tombstones (deleted health data currently never leaves the server).
5. C3: athlete-level deletion must also remove push subscriptions and R2 files.

Then C4 (export), D8-D11 (records, breach plan, DPIA, retention).
