import Link from "next/link";
import { Empty, td, th, title } from "@/app/a/coach/sheet";
import { formatDate, today as calendarToday, ymdOf } from "@/lib/dates";
import { t } from "@/lib/i18n";
import { phoneAthletes, phoneCoach } from "@/lib/phone-coach";
import { prisma } from "@/lib/prisma";
import { daysBetween } from "@/lib/schedule";

export const dynamic = "force-dynamic";

/** Every athlete's meets: the ones coming, soonest first, then the last few. */
export default async function PhoneMeets() {
  const coach = await phoneCoach();
  if (!coach) return null;
  const today = ymdOf(calendarToday());
  const athletes = await phoneAthletes(coach.id);
  const names = new Map(athletes.map((a) => [a.id, a.name]));
  const meets = await prisma.meet.findMany({
    where: { athleteId: { in: athletes.map((a) => a.id) } },
    orderBy: { date: "asc" },
    select: { id: true, athleteId: true, name: true, date: true, federation: true, weightClass: true },
  });
  const checklist = await prisma.meetTask.findMany({ where: { meetId: { in: meets.map((m) => m.id) }, deletedAt: null }, select: { meetId: true, done: true } });
  const coming = meets.filter((m) => ymdOf(m.date) >= today);
  const past = meets.filter((m) => ymdOf(m.date) < today).reverse().slice(0, 6);

  const table = (label: string, list: typeof meets, ahead: boolean) => (
    <table className="-mx-4 w-[calc(100%+2rem)] border-collapse text-[14px]">
      <thead>
        <tr>
          <th className={`${th} pl-4`}>{label}</th>
          <th className={`${th} pr-4 text-right`}>{ahead ? t("Days") : t("Date")}</th>
        </tr>
      </thead>
      <tbody>
        {list.map((m) => {
          const tasks = checklist.filter((x) => x.meetId === m.id);
          const done = tasks.filter((x) => x.done).length;
          return (
            <tr key={m.id}>
              <td className={`${td} h-[52px] pl-4`}>
                <Link href={`/a/coach/${m.athleteId}/meet?meet=${m.id}`} className="block py-1.5">
                  <span className="block truncate font-medium">{m.name}</span>
                  <span className="block truncate text-[12px] text-muted">
                    {[names.get(m.athleteId), m.federation, m.weightClass, ahead && tasks.length > 0 ? t("{done}/{of} checklist", { done, of: tasks.length }) : null].filter(Boolean).join(" · ")}
                  </span>
                </Link>
              </td>
              <td className={`${td} whitespace-nowrap pr-4 text-right ${ahead ? "text-foreground" : "text-muted"}`}>
                {ahead ? daysBetween(today, ymdOf(m.date)) : formatDate(ymdOf(m.date))}
              </td>
            </tr>
          );
        })}
      </tbody>
    </table>
  );

  return (
    <main className="flex flex-col gap-4">
      <h1 className={title}>{t("Meets")}</h1>
      {meets.length === 0 && <Empty>{t("No meets yet. Add one from an athlete's Meet page.")}</Empty>}
      {coming.length > 0 && table(t("COMING UP"), coming, true)}
      {past.length > 0 && table(t("DONE"), past, false)}
    </main>
  );
}
