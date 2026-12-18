import Link from "next/link";
import { PhoneActions } from "@/app/a/coach/PhoneActions";
import { Empty, tab, tabRow, title } from "@/app/a/coach/sheet";
import { ChatView } from "@/components/tracking/ChatView";
import { loadSettings } from "@/lib/coach-settings";
import { t } from "@/lib/i18n";
import { allows, phoneAthletes, phoneCoach } from "@/lib/phone-coach";
import { chatSummary, getMessages } from "@/lib/queries";

export const dynamic = "force-dynamic";

/** Every chat in one place: pick the athlete along the top, their thread below. */
export default async function PhoneChats({ searchParams }: { searchParams: Promise<{ athlete?: string }> }) {
  const coach = await phoneCoach();
  if (!coach) return null;
  await loadSettings(coach.id);
  const athletes = await phoneAthletes(coach.id);
  const chats = await chatSummary(athletes.map((a) => a.id));
  const { athlete: asked } = await searchParams;
  // The one asked for, else whoever wrote last and isn't read yet, else whoever wrote last.
  const byLast = [...athletes].sort((a, b) => (chats.get(b.id)?.last?.createdAt ?? "").localeCompare(chats.get(a.id)?.last?.createdAt ?? ""));
  const picked = athletes.find((a) => a.id === asked) ?? byLast.find((a) => (chats.get(a.id)?.unread ?? 0) > 0) ?? byLast[0];

  if (!picked) {
    return (
      <main>
        <h1 className={title}>{t("Chats")}</h1>
        <Empty>{t("No athletes yet. Add them in the desktop app; they show up here once it has synced.")}</Empty>
      </main>
    );
  }
  const messages = await getMessages(picked.id);
  const unread = messages.filter((m) => m.sender === "athlete" && !m.readAt).length;

  return (
    <main className="flex flex-col">
      <h1 className={title}>{t("Chats")}</h1>
      <nav aria-label={t("Athletes")} className={`${tabRow} mt-2`}>
        {byLast.map((a) => {
          const on = a.id === picked.id;
          const count = chats.get(a.id)?.unread ?? 0;
          return (
            <Link key={a.id} href={`/a/coach/chats?athlete=${a.id}`} scroll={false} aria-current={on ? "page" : undefined} className={tab(on)}>
              {a.name.split(" ")[0]}
              {count > 0 && <span className="tabular-nums text-accent">{count}</span>}
            </Link>
          );
        })}
      </nav>
      <div className="flex items-center justify-between pt-3">
        <Link href={`/a/coach/${picked.id}`} className="text-[14px] font-medium">
          {picked.name} ›
        </Link>
      </div>
      {/* The composer sits above the bottom bar, not under it. */}
      <div className="[&_.sticky]:bottom-[calc(56px+env(safe-area-inset-bottom))]">
        <PhoneActions clips={{}}>
          {allows(picked.share.role, "review") ? (
            <ChatView key={picked.id} athlete={{ id: picked.id, name: picked.name }} messages={messages} unread={unread} hasLink={picked.accessToken !== null} />
          ) : (
            <p className="mt-4 text-[12px] text-muted">{t("Shared with you to look at: nothing can be changed here.")}</p>
          )}
        </PhoneActions>
      </div>
    </main>
  );
}
