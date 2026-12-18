# Records of processing (GDPR Art. 30)

Kept by [your full name], [email]. (This file is published with the source: keep private details out.) Last reviewed: [date].
The under-250 exemption does not apply: Topset regularly processes health data (Art. 9).

## A. Topset as controller

| | Website | Coach accounts |
|---|---|---|
| Purpose | Present Topset, offer downloads | Provide accounts, sign-in, sync; keep the service secure |
| Legal basis | Art. 6(1)(f), running the site safely | Art. 6(1)(b) contract; Art. 6(1)(f) security |
| Data subjects | Visitors | Coaches |
| Data | Server log: IP, time, page, browser | Username, name, password hash, session token hashes + last use, settings, logo; IP + username of failed sign-ins |
| Recipients | Vercel (host), Cloudflare (videos) | Vercel, Turso |
| Transfers | US companies: DPF / SCCs | US companies: DPF / SCCs |
| Retention | Provider log retention ([Vercel log retention]) | Until account deletion; idle sessions 90 days; failed sign-ins 15 min |
| Security | See terms §5 | See terms §5 |

## B. Topset as processor (for coaches, Art. 30(2))

| | |
|---|---|
| Controllers | Each coach with an account (list = Coach table) |
| Processing | Hosting the athlete app, coach phone app, sync between the coach's computers, push notifications, media storage |
| Data | Athlete name, plans, logged sets, meets, chat, check-ins; health data: bodyweight, nutrition, injuries, body photos, lifting videos; push subscriptions |
| Sub-processors | Vercel (EU region), Turso ([region]), Cloudflare R2 (EU jurisdiction), push services (Google, Apple, Mozilla) |
| Transfers | DPF / SCCs per provider |
| Retention | Media: 30 days after the coach's app saved it, 90 days max. Deleted data: purged after ~100 days. Everything: deleted at once with the coach account |
| Security | See terms §5 (Part B) |
