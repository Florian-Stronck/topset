# Personal data breach procedure (GDPR Art. 33/34)

## 1. Notice it
Signs: Vercel, Turso or Cloudflare security emails; odd sign-ins or sync errors; a lost laptop with
the desktop app; a leaked key or athlete link; a report from a coach or athlete.

## 2. Contain it (first hour)
- Leaked server secret: rotate it in Vercel → Settings → Environment Variables and redeploy.
  `TURSO_AUTH_TOKEN` (and create a new token in Turso), `TOPSET_VIDEO_ACCESS_KEY_ID` /
  `TOPSET_VIDEO_SECRET_ACCESS_KEY` (Cloudflare R2), `TOPSET_VAPID_*`, `CRON_SECRET`,
  `TOPSET_ADMIN_SETUP_CODE`, the preview bypass secret.
- Compromised coach account: turn it off (admin → Coaches), which deletes its sessions.
- Leaked athlete link: the coach makes a new link; the old one stops at once.
- Lost laptop: the coach signs out other computers (Settings → Account). The token on disk is
  encrypted per Windows user.

## 3. Assess (within 24 hours)
What data, whose, how many, since when, is it still exposed, how likely is harm. Health data and
minors weigh heavily.

## 4. Notify
- **As processor (athlete data):** tell every affected coach without undue delay, at most 48 hours
  (terms, Part B §8), with the facts known so far. The coach decides on notifying the CNPD and athletes.
- **As controller (coach accounts, website):** notify the CNPD within 72 hours unless the breach is
  unlikely to risk anyone's rights (cnpd.public.lu, data breach form). If the risk is high, tell the
  coaches affected directly.

## 5. Log every incident
Keep a line per incident, even ones not notified: date, what happened, data and people affected,
what was done, who was told and when. File: [where you keep it].
