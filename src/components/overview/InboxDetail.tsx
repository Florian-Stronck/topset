"use client";

import Link from "next/link";
import { Fragment, useState, useTransition, type RefObject } from "react";
import { answerAthleteMeeting, markChatRead, markMovesSeen, markReviewed, sendChatMessage, sendMessage, undoMove } from "@/app/tracking/actions";
import { RowVideos } from "@/components/RowVideos";
import { formatDate } from "@/lib/dates";
import { t } from "@/lib/i18n";
import type { InboxItem } from "@/lib/inbox";

export const KIND_LABEL: Record<InboxItem["kind"], string> = {
  session: "Session",
  message: "Message",
  meeting: "Meeting",
  move: "Moved",
  program: "Program",
  training: "Training",
  wellness: "Wellness",
  weight: "Weight",
  link: "Check-ins",
  pr: "PR",
};

/** What "done" means for an item, if it can be done from here: reviewed, read, seen. */
export function doneAction(item: InboxItem): (() => Promise<unknown>) | null {
  if (item.kind === "session" && item.session) return () => markReviewed([item.session!.dayId], true);
  if (item.kind === "message") return () => markChatRead(item.athleteId);
  if (item.kind === "move" && item.moveId) return () => markMovesSeen(item.athleteId, [item.moveId!]);
  return null;
}

const plain = "btn";
const primary = "btn-pri";

function Kbd({ children }: { children: string }) {
  return <kbd>{children}</kbd>;
}

/**
 * The item picked in the queue, with what it takes to clear it right here: a session's
 * sets against the plan with a note back, the messages with a reply, a moved session or a
 * meeting to answer — or the way to the page that fixes it.
 */
export function InboxDetail({
  item,
  replyRef,
  onCleared,
  onSnooze,
}: {
  item: InboxItem;
  replyRef: RefObject<HTMLTextAreaElement | null>;
  /** Called once the item is dealt with, so the queue can move on before the refresh lands. */
  onCleared: () => void;
  onSnooze: (forever?: boolean) => void;
}) {
  const [draft, setDraft] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const run = (work: () => Promise<unknown>) =>
    start(async () => {
      setError(null);
      try {
        await work();
        setDraft("");
        onCleared();
      } catch (e) {
        setError(e instanceof Error ? e.message : t("That didn't work."));
      }
    });
  const done = doneAction(item);
  const s = item.session;
  // Exercises whose videos are open under them.
  const [watching, setWatching] = useState<Set<string>>(new Set());
  const watch = (id: string) =>
    setWatching((was) => {
      const next = new Set(was);
      if (!next.delete(id)) next.add(id);
      return next;
    });

  const reply =
    item.kind === "session" && s
      ? () => sendMessage(item.athleteId, s.dayId, s.ymd, draft)
      : item.kind === "message"
        ? async () => {
            await sendChatMessage(item.athleteId, draft);
            await markChatRead(item.athleteId);
          }
        : null;

  return (
    <section aria-label={t("Selected item")} className="flex min-w-0 flex-col gap-3 px-5 py-3.5">
      <header className="flex flex-wrap items-baseline gap-x-2.5 gap-y-1">
        <span className="text-[15px] font-semibold">{item.athlete}</span>
        <span className="text-[12px] text-muted-2">{t(KIND_LABEL[item.kind])}</span>
        <Link href={item.href} className="ml-auto text-[12px] text-muted hover:text-foreground">
          {item.hrefLabel}
        </Link>
        {s && (
          <div className="w-full text-[12px] text-muted">
            {s.phase}, {t("week {n}", { n: s.week })}, {s.label}, {formatDate(s.ymd)}. {t("{done}/{of} sets", { done: s.done, of: s.prescribed })}
          </div>
        )}
      </header>

      <div className="flex flex-1 flex-col gap-3">
        {s ? (
          <div className="overflow-x-auto">
            <table className="sheet min-w-[520px]">
              <thead>
                <tr>
                  <th>{t("Exercise")}</th>
                  <th>{t("Plan")}</th>
                  {Array.from({ length: Math.max(1, ...s.lines.map((l) => l.sets.length)) }, (_, i) => (
                    <th key={i} className="w-[76px] border-l border-line">
                      {t("Set {n}", { n: i + 1 })}
                    </th>
                  ))}
                  <th className="num">{t("RPE vs plan")}</th>
                </tr>
              </thead>
              <tbody>
                {s.lines.map((line) => {
                  const cols = Math.max(1, ...s.lines.map((l) => l.sets.length));
                  return (
                    <Fragment key={line.id}>
                    <tr className="align-top">
                      <td className="py-2">
                        {line.exercise}
                        {line.videos.length > 0 ? (
                          <button
                            type="button"
                            onClick={() => watch(line.id)}
                            aria-expanded={watching.has(line.id)}
                            className="ml-2 text-[11.5px] text-muted underline-offset-2 hover:text-foreground hover:underline aria-expanded:text-foreground"
                          >
                            {t(line.videos.length === 1 ? "{n} video" : "{n} videos", { n: line.videos.length })}
                          </button>
                        ) : (
                          line.video && (
                            <Link href={item.href} className="ml-2 text-[11.5px] text-muted underline-offset-2 hover:text-foreground hover:underline">
                              {t("Video")}
                            </Link>
                          )
                        )}
                        {line.note && <div className="mt-0.5 text-[11.5px] text-muted">“{line.note}”</div>}
                      </td>
                      <td className="py-2 text-muted">{line.prescribed}</td>
                      {Array.from({ length: cols }, (_, i) => {
                        const set = line.sets[i];
                        const [lift, rpe] = set ? set.text.split(" @") : [];
                        return (
                          <td key={i} className={`border-l border-line py-2 whitespace-nowrap ${set?.pr ? "text-pr" : ""}`}>
                            {lift}
                            {rpe && <span className={set.over ? "text-warn" : "text-muted-2"}> @{rpe}</span>}
                          </td>
                        );
                      })}
                      <td
                        className={`num py-2 ${
                          line.delta === null ? "" : Math.abs(line.delta) >= 1 ? "text-miss" : Math.abs(line.delta) >= 0.5 ? "text-warn" : "text-muted"
                        }`}
                      >
                        {line.delta === null ? "" : line.delta > 0 ? `+${line.delta}` : line.delta}
                      </td>
                    </tr>
                    {watching.has(line.id) && (
                      <tr>
                        <td colSpan={cols + 3} className="py-2">
                          <RowVideos rowId={line.id} exercise={line.exercise} videos={line.videos} />
                        </td>
                      </tr>
                    )}
                    </Fragment>
                  );
                })}
              </tbody>
            </table>
          </div>
        ) : item.message ? (
          <ul className="flex flex-col">
            {item.message.recent.map((m, i) => (
              <li key={i} className="flex gap-3 border-b border-line py-1.5 text-[13px] leading-snug">
                <span className="w-10 shrink-0 text-muted-2">{m.mine ? t("You") : ""}</span>
                <span className={m.mine ? "text-muted" : ""}>{m.body}</span>
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-[13px] leading-relaxed">{item.text}</p>
        )}

        {reply && (
          <div className="mt-auto flex flex-col gap-2">
            <label htmlFor="inbox-reply" className="text-[12px] text-muted">
              {item.kind === "session" ? t("Note on this session, {name} sees it in the app", { name: item.athlete }) : t("Reply")}
            </label>
            <textarea
              id="inbox-reply"
              ref={replyRef}
              rows={2}
              value={draft}
              onChange={(e) => setDraft(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter" && (e.ctrlKey || e.metaKey) && draft.trim()) run(reply);
                if (e.key === "Escape") e.currentTarget.blur();
              }}
              className="w-full resize-none rounded-[4px] border border-border bg-background px-2 py-1.5 text-[13px] outline-none focus:border-accent"
            />
          </div>
        )}

        {error && <p className="text-[12px] text-miss">{error}</p>}

        <div className={`flex flex-wrap items-center justify-end gap-2 ${reply ? "" : "mt-auto"}`}>
          <button type="button" className={plain} disabled={pending} onClick={() => onSnooze(item.kind === "pr")}>
            {item.kind === "pr" ? t("Dismiss") : t("Snooze till tomorrow")}
            <Kbd>S</Kbd>
          </button>
          {item.kind === "meeting" && item.meetingId && (
            <>
              <button type="button" className={plain} disabled={pending} onClick={() => run(() => answerAthleteMeeting(item.meetingId!, false))}>
                {t("Decline")}
              </button>
              <button type="button" className={primary} disabled={pending} onClick={() => run(() => answerAthleteMeeting(item.meetingId!, true))}>
                {t("Accept")}
              </button>
            </>
          )}
          {item.kind === "move" && item.moveId && (
            <button type="button" className={plain} disabled={pending} onClick={() => run(() => undoMove(item.moveId!))}>
              {t("Put it back")}
            </button>
          )}
          {reply && (
            <button type="button" className={plain} disabled={pending || !draft.trim()} onClick={() => run(reply)}>
              {item.kind === "session" ? t("Send note") : t("Send reply")}
            </button>
          )}
          {done && (
            <button type="button" className={primary} disabled={pending} onClick={() => run(done)}>
              {item.kind === "session" ? t("Mark reviewed") : item.kind === "message" ? t("Mark read") : t("Got it")}
              <Kbd>E</Kbd>
            </button>
          )}
          {!done && item.kind !== "meeting" && item.kind !== "pr" && (
            <Link href={item.href} className={primary}>
              {item.hrefLabel}
            </Link>
          )}
        </div>
      </div>
    </section>
  );
}
