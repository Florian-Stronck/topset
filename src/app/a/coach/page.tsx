import Link from "next/link";
import { signOut } from "@/app/a/coach/actions";
import { Heading } from "@/app/a/coach/parts";
import { Empty, row, td, th, title } from "@/app/a/coach/sheet";
import { loadOverview } from "@/app/overview/data";
import { athleteToday } from "@/lib/athlete-today";
import { LOCALE, t } from "@/lib/i18n";
import type { InboxItem, InboxKind } from "@/lib/inbox";
import { phoneCoach } from "@/lib/phone-coach";
import { chatSummary, getOverview } from "@/lib/queries";
import { activeSettings } from "@/lib/settings";

export const dynamic = "force-dynamic";

/** Where each kind of thing waiting on the coach is dealt with on the phone. */
function phoneHref(item: InboxItem): string {
  const base = `/a/coach/${item.athleteId}`;
  const where: Record<InboxKind, string> = {
    session: `${base}/training${item.session ? `?week=${item.session.week}` : ""}`,
    pr: `${base}/training`,
    training: `${base}/training`,
    program: `${base}/training?view=plan`,
    message: `/a/coach/chats?athlete=${item.athleteId}`,
    meeting: `${base}/schedule`,
    move: `${base}/schedule`,
    wellness: `${base}/body?view=wellness`,
    weight: `${base}/body?view=wellness`,
    link: `${base}/profile`,
  };
  return where[item.kind];
}

/** Each kind's word, in its colour, at the end of its row. */
const STATUS: Partial<Record<InboxKind, { label: string; className: string }>> = {
  session: { label: "Review", className: "text-accent" },
  message: { label: "Chat", className: "text-muted" },
  meeting: { label: "Answer", className: "text-warn" },
  move: { label: "Moved", className: "text-muted" },
  pr: { label: "PR", className: "text-pr" },
};

/**
 * The coach's morning on the phone: what needs them (sessions to review, messages, meeting
 * requests, flags), counts on top, and who trains today — the desktop Overview's inbox.
 */
export default async function PhoneHome() {
  const coach = await phoneCoach();
  if (!coach) return null;
  const now = new Date();
  const today = await athleteToday();
  const { athletes, targetsByBlock, linked } = await getOverview(now, coach.id);
  const chats = await chatSummary(athletes.map((a) => a.id));
  const data = await loadOverview(now, { athletes, targetsByBlock, linked, chats, coachId: coach.id });

  const items = [...data.items].sort((a, b) => Number(b.urgent) - Number(a.urgent) || (b.at ?? "").localeCompare(a.at ?? ""));
  const toReview = data.items.filter((i) => i.kind === "session").length;
  const firstReview = items.find((i) => i.kind === "session");
  const unread = [...chats.values()].reduce((n, c) => n + c.unread, 0);
  const next = data.rows.filter((r) => r.meet && r.meet.days >= 0).sort((a, b) => a.meet!.days - b.meet!.days)[0];
  const trainingToday = athletes.flatMap((a) => {
    const s = (data.sessions.get(a.id) ?? []).find((x) => x.ymd === today);
    if (!s) return [];
    const rows = s.rows.filter((r) => r.exercise.trim() !== "");
    const logged = rows.filter((r) => r.logs.some((l) => l.done) || r.actualWeight !== null).length;
    return [{ athlete: a, label: s.label, logged, of: rows.length }];
  });
  const hour = now.getHours();
  const name = coach.name.split(" ")[0];
  const greeting = hour < 12 ? t("Morning, {name}", { name }) : hour < 18 ? t("Afternoon, {name}", { name }) : t("Evening, {name}", { name });

  const facts = [
    <Link key="r" href={firstReview ? phoneHref(firstReview) : "/a/coach/athletes"} className={toReview > 0 ? "text-accent" : ""}>
      {toReview} {t("to review")}
    </Link>,
    <Link key="u" href="/a/coach/chats">
      {unread} {t("unread")}
    </Link>,
    next ? (
      <Link key="m" href="/a/coach/meets">
        {next.meet!.days} {t("days to {meet}", { meet: next.meet!.name })}
      </Link>
    ) : null,
  ].filter(Boolean);

  return (
    <main className="flex flex-col">
      <header className="flex items-start justify-between gap-3 pb-3">
        <div className="min-w-0">
          <h1 className={`truncate ${title}`}>{greeting}</h1>
          <p className="mt-1 text-[13px] text-muted">
            {now.toLocaleDateString(LOCALE[activeSettings().language], { weekday: "long", day: "numeric", month: "long" })}.{" "}
            {facts.map((f, i) => (
              <span key={i}>
                {i > 0 && ", "}
                {f}
              </span>
            ))}
          </p>
        </div>
        <form action={signOut}>
          <button type="submit" className="btn h-8 shrink-0 text-muted">
            {t("Sign out")}
          </button>
        </form>
      </header>

      <Heading>{t("NEEDS YOU")}</Heading>
      {items.length === 0 ? (
        <Empty>{t("Nothing waiting on you.")}</Empty>
      ) : (
        <ul>
          {items.slice(0, 12).map((item) => {
            const status = item.urgent ? { label: "Today", className: "text-miss" } : STATUS[item.kind];
            return (
              <li key={item.key}>
                <Link href={phoneHref(item)} className={row}>
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-[14px] font-medium">{item.athlete}</span>
                    <span className="line-clamp-2 text-[13px] text-muted">{item.text}</span>
                  </span>
                  {status && <span className={`shrink-0 text-[12px] ${status.className}`}>{t(status.label)}</span>}
                </Link>
              </li>
            );
          })}
        </ul>
      )}

      {trainingToday.length > 0 && (
        <table className="-mx-4 mt-4 w-[calc(100%+2rem)] border-collapse text-[13px]">
          <thead>
            <tr>
              <th className={`${th} pl-4`}>{t("TRAINING TODAY")}</th>
              <th className={th}>{t("Session")}</th>
              <th className={`${th} pr-4 text-right`}>{t("Logged")}</th>
            </tr>
          </thead>
          <tbody>
            {trainingToday.map((s) => (
              <tr key={s.athlete.id}>
                <td className={`${td} pl-4`}>
                  <Link href={`/a/coach/${s.athlete.id}/training`} className="block">
                    {s.athlete.name}
                  </Link>
                </td>
                <td className={`${td} text-muted`}>{s.label}</td>
                <td className={`${td} pr-4 text-right ${s.logged > 0 ? "text-ok" : "text-muted"}`}>{s.logged > 0 ? `${s.logged} / ${s.of}` : t("not started")}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </main>
  );
}
