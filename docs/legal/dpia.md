# Data protection impact assessment (GDPR Art. 35)

Topset, online service for the athlete app and sync. Prepared by [name], [date]. Builds on
`docs/gdpr-review.md` (technical review).

## Why a DPIA
Health data of athletes (bodyweight, injuries, nutrition, body photos), possibly of minors, processed
through a new service. Each alone may not require one; together a short DPIA is the safe choice.

## The processing
Coaches plan training on their computers and sync to the service. Athletes open a private link on
their phone, see their plan, log sets, weigh-ins, nutrition, injuries, check-ins, chat with the
coach and can send photos and videos. Coaches are controllers; Topset is processor.

## Necessity and proportionality
- Only what coaching needs is collected; every health field is optional for the athlete.
- Explicit consent recorded in the app before use; withdrawable under Tools; parent's agreement
  confirmed for under-16s.
- Media kept 30 days after the coach saved it, 90 days max; deleted data purged after ~100 days;
  a full export per athlete and deletion by the coach at any time.
- No analytics, no advertising, no profiling, no automated decisions.

## Risks and measures

| Risk | Likelihood / severity | Measures | Remaining |
|---|---|---|---|
| Athlete link leaks (shared screenshot, lost phone) | Medium / high | 192-bit secret, revocable at once, no-referrer, noindex; consent notice tells athletes to keep it private | Low-medium |
| Server or database breach | Low / high | EU region, keys only in hosting settings, hashed passwords and tokens, short-lived signed media links, breach procedure | Low |
| Coach account taken over | Low / high | Rate limits and lockouts per address, idle sessions expire, sign out other computers, admin can turn accounts off | Low |
| Data kept too long | Medium / medium | Automatic purges (media, deleted data, sign-in tries); account deletion erases everything | Low |
| Transfer to US providers | Medium / medium | EU regions, provider DPAs, DPF / SCCs, encrypted push payloads | Low-medium |
| Minors' data without a parent's agreement | Medium / high | Consent screen asks for it; terms put it on the coach | Medium (depends on coaches) |
| Lost coach laptop | Medium / medium | Token encrypted per Windows user; sign out other computers | Medium (local database is not encrypted) |

## Outcome
Residual risk acceptable with the measures above. Open points: encrypt the desktop database at rest
(option), confirm Turso region is EU, sign provider DPAs. Review this DPIA when the processing changes.
