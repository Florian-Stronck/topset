"use client";

import type { Unit } from "@prisma/client";
import { useEffect, useRef, useState, useTransition } from "react";
import * as actions from "@/app/a/actions";
import type { SetPatch } from "@/app/a/actions";
import { synced } from "@/components/athlete/WriteSync";

const logSet = synced(actions.logSet);
const logSets = synced(actions.logSets);
const removeSet = synced(actions.removeSet);
const saveAthleteNotes = synced(actions.saveAthleteNotes);
import { Check } from "@/components/athlete/icons";
import { RowClips } from "@/components/athlete/RowClips";
import { beep, openAudio } from "@/components/athlete/beep";
import { Trophy } from "@/components/CheckinIcon";
import type { AthleteRow, AthleteSession } from "@/lib/athlete-queries";
import { t } from "@/lib/i18n";
import { formatDuration, parseDuration, restSeconds, volumeText } from "@/lib/duration";
import { formatSet, type SetLogData } from "@/lib/setlog";

/** A number as typed on a phone: "82,5" is as good as "82.5"; blank is nothing. */
function parse(text: string): number | null {
  const n = Number(text.replace(",", ".").trim());
  return text.trim() === "" || !Number.isFinite(n) ? null : n;
}

const blank = (setIndex: number): SetLogData => ({
  id: `new-${setIndex}`,
  setIndex,
  weight: null,
  reps: null,
  rpe: null,
  rir: null,
  seconds: null,
  done: false,
  pr: false,
  loggedAt: new Date().toISOString(),
});

type Effort = "RPE" | "RIR";
type SetEntry = { setIndex: number; patch: SetPatch };
const round = (n: number) => Math.round(n * 100) / 100;

function finishedRow(row: AthleteRow) {
  return row.logs.filter((l) => l.done).length >= Math.max(1, row.sets ?? 1);
}

/** The set to flag when the athlete says "that was a PR": the heaviest done, then the most reps. */
function topSet(logs: SetLogData[]): SetLogData | null {
  let top: (SetLogData & { weight: number }) | null = null;
  for (const l of logs) {
    if (!l.done || l.weight === null) continue;
    if (!top || l.weight > top.weight || (l.weight === top.weight && (l.reps ?? 0) > (top.reps ?? 0))) top = { ...l, weight: l.weight };
  }
  return top;
}

/**
 * A day's exercises as a timeline. Each opens to its effort scale (RPE or RIR, per
 * exercise), a line of big fields per set — weight, reps, effort — and a note. The circle
 * fills as sets are ticked, and ticks the whole exercise off in one tap. A set can be
 * flagged as a PR, for the coach to see in Tracking and Overview.
 */
export function SessionLogger({
  token,
  unit,
  session,
  onProgress,
}: {
  token: string;
  unit: Unit;
  session: AthleteSession;
  /** Sets done and prescribed across the day, after every change. */
  onProgress?: (done: number, prescribed: number) => void;
}) {
  const [rows, setRows] = useState(session.rows);
  const [error, setError] = useState<string | null>(null);
  const [, startTransition] = useTransition();
  const [rest, setRest] = useState<{ endAt: number; audio: AudioContext | null } | null>(null);
  const [open, setOpen] = useState<Set<string>>(() => {
    const first = session.rows.find((r) => !finishedRow(r));
    return new Set(first ? [first.id] : []);
  });

  function run(action: () => Promise<void>) {
    startTransition(async () => {
      try {
        await action();
        setError(null);
      } catch {
        setError(t("Couldn't save. Check your connection and try again."));
      }
    });
  }

  function update(next: AthleteRow[]) {
    setRows(next);
    onProgress?.(
      next.reduce((n, r) => n + r.logs.filter((l) => l.done).length, 0),
      next.reduce((n, r) => n + Math.max(1, r.sets ?? 1), 0),
    );
  }

  function applyLogs(rowId: string, sets: SetEntry[]) {
    update(
      rows.map((r) => {
        if (r.id !== rowId) return r;
        const logs = [...r.logs];
        for (const { setIndex, patch } of sets) {
          const at = logs.findIndex((l) => l.setIndex === setIndex);
          const merged = { ...(at >= 0 ? logs[at] : blank(setIndex)), ...patch } as SetLogData;
          if (at >= 0) logs[at] = merged;
          else logs.push(merged);
        }
        return { ...r, logs: logs.sort((a, b) => a.setIndex - b.setIndex) };
      }),
    );
  }

  function setLog(rowId: string, setIndex: number, patch: SetPatch) {
    applyLogs(rowId, [{ setIndex, patch }]);
    run(() => logSet(token, rowId, setIndex, patch));
  }

  function setAll(rowId: string, sets: SetEntry[]) {
    applyLogs(rowId, sets);
    run(() => logSets(token, rowId, sets));
  }

  function dropSet(rowId: string, setIndex: number) {
    update(
      rows.map((r) =>
        r.id !== rowId
          ? r
          : {
              ...r,
              logs: r.logs
                .filter((l) => l.setIndex !== setIndex)
                .map((l) => (l.setIndex > setIndex ? { ...l, setIndex: l.setIndex - 1 } : l)),
            },
      ),
    );
    run(() => removeSet(token, rowId, setIndex));
  }

  function setNotes(rowId: string, notes: string) {
    update(rows.map((r) => (r.id === rowId ? { ...r, athleteNotes: notes || null } : r)));
    run(() => saveAthleteNotes(token, rowId, notes));
  }

  function toggleOpen(rowId: string) {
    setOpen((was) => {
      const next = new Set(was);
      if (next.has(rowId)) next.delete(rowId);
      else next.add(rowId);
      return next;
    });
  }

  return (
    <div className="mt-3">
      {error && (
        <div className="mb-3 rounded-xl border border-accent/40 bg-accent-soft px-3 py-2 text-[13px]">{error}</div>
      )}

      {rows.length === 0 ? (
        <div className="rounded-2xl border border-border bg-surface px-5 py-6 text-center text-[13px] text-muted">
          {t("Nothing written for this day yet.")}
        </div>
      ) : (
        <ol className="relative">
          {/* The thread the exercises hang from, circle to circle. */}
          {rows.length > 1 && <span aria-hidden className="absolute bottom-8 left-[13px] top-4 w-[2px] rounded bg-accent/70" />}
          {rows.map((row) => (
            <ExerciseItem
              key={row.id}
              token={token}
              day={session.ymd}
              row={row}
              unit={unit}
              open={open.has(row.id)}
              onToggleOpen={() => toggleOpen(row.id)}
              onAll={(sets) => setAll(row.id, sets)}
              onLog={(i, patch) => setLog(row.id, i, patch)}
              onDrop={(i) => dropSet(row.id, i)}
              onNotes={(notes) => setNotes(row.id, notes)}
              onRest={(seconds) => setRest((r) => ({ endAt: Date.now() + seconds * 1000, audio: openAudio(r?.audio ?? null) }))}
            />
          ))}
        </ol>
      )}
      {rest && <RestTimer key={rest.endAt} endAt={rest.endAt} audio={rest.audio} onEnd={() => setRest(null)} onAdd={(s) => setRest({ ...rest, endAt: rest.endAt + s * 1000 })} />}
    </div>
  );
}

function ExerciseItem({
  token,
  day,
  row,
  unit,
  open,
  onToggleOpen,
  onAll,
  onLog,
  onDrop,
  onNotes,
  onRest,
}: {
  token: string;
  /** The session's day, which a video is filed under. */
  day: string;
  row: AthleteRow;
  unit: Unit;
  open: boolean;
  onToggleOpen: () => void;
  onAll: (sets: SetEntry[]) => void;
  onLog: (setIndex: number, patch: SetPatch) => void;
  onDrop: (setIndex: number) => void;
  onNotes: (notes: string) => void;
  /** A set was ticked off: rest starts, for this long. */
  onRest: (seconds: number) => void;
}) {
  const [extra, setExtra] = useState(0);
  // RPE or RIR, for this exercise: however it was logged before, else however it is written.
  const [effort, setEffort] = useState<Effort>(() =>
    row.logs.some((l) => l.rir !== null)
      ? "RIR"
      : row.logs.some((l) => l.rpe !== null)
        ? "RPE"
        : row.prescription.startsWith("RIR")
          ? "RIR"
          : "RPE",
  );
  const u = unit === "LB" ? "lb" : "kg";
  const planned = Math.max(1, row.sets ?? 1);
  const logOf = (i: number) => row.logs.find((l) => l.setIndex === i) ?? null;
  const loads = row.loads.filter((l): l is number => l !== null);
  // Nothing prescribed falls back on what was done last time, set for set.
  const lastSet = (i: number) => row.lastTime?.sets[Math.min(i, row.lastTime.sets.length - 1)] ?? null;
  const loadOf = (i: number) => row.loads[i] ?? loads[loads.length - 1] ?? lastSet(i)?.weight ?? null;
  const repsOf = (i: number) => row.reps ?? lastSet(i)?.reps ?? null;
  const target = loads.length === 0 ? null : loads[loads.length - 1];
  const finished = finishedRow(row);
  const doneLogs = row.logs.filter((l) => l.done);
  const prLogs = row.logs.filter((l) => l.pr);
  const top = topSet(row.logs);
  const lastLogged = row.logs.reduce((m, l) => Math.max(m, l.setIndex + 1), 0);
  const count = Math.max(planned, lastLogged + extra);
  const timed = row.duration !== null;
  const restFor = restSeconds(row.restTime);
  const rested = () => {
    if (restFor) onRest(restFor);
  };

  /** Ticked off without anything typed means it went as written. */
  const asWritten = (i: number): SetPatch => {
    const log = logOf(i);
    if (timed) return { done: true, seconds: log?.seconds ?? row.duration };
    return { done: true, weight: log?.weight ?? loadOf(i), reps: log?.reps ?? repsOf(i) };
  };

  /** The timer ran a round: it goes on the first set not yet done, or a new one. */
  function roundDone(seconds: number) {
    let i = 0;
    while (logOf(i)?.done) i++;
    onLog(i, { ...asWritten(i), seconds });
    rested();
  }

  function toggleDone() {
    const sets = Array.from({ length: planned }, (_, i) => i);
    if (finished) return onAll(sets.map((i) => ({ setIndex: i, patch: { done: false } })));
    onAll(sets.filter((i) => !logOf(i)?.done).map((i) => ({ setIndex: i, patch: asWritten(i) })));
  }

  /** On: the top set is the PR. Off: no set is. */
  function togglePr() {
    if (prLogs.length > 0) return onAll(prLogs.map((l) => ({ setIndex: l.setIndex, patch: { pr: false } })));
    if (top) onAll([{ setIndex: top.setIndex, patch: { pr: true } }]);
  }

  // Closed, a logged exercise lists its sets as done; otherwise it says what is asked.
  const summary = !open && doneLogs.length > 0 ? doneLogs : null;

  return (
    <li className="relative pb-6 pl-11 last:pb-1">
      <ProgressRing done={Math.min(doneLogs.length, planned)} of={planned} finished={finished} onClick={toggleDone} />

      <button type="button" onClick={onToggleOpen} aria-expanded={open} className="flex w-full items-start gap-3 text-left">
        <div className="min-w-0 flex-1">
          <h2 className="flex items-center gap-1.5 text-[16px] font-semibold leading-snug">
            <span className="min-w-0">{row.exercise}</span>
            {prLogs.length > 0 && (
              <span className="flex shrink-0 items-center gap-0.5 rounded-md bg-pr/15 px-1.5 py-0.5 text-[11px] font-bold text-pr">
                <Trophy size={11} /> {t("PR")}
              </span>
            )}
          </h2>
          <div className="mt-0.5 text-[14px] tabular-nums">
            {summary !== null ? (
              <span className="text-muted">
                {summary.map((l, i) => (
                  <span key={l.setIndex} className={l.pr ? "font-medium text-pr" : undefined}>
                    {i > 0 && <span className="text-muted"> · </span>}
                    {formatSet(l)}
                  </span>
                ))}
              </span>
            ) : (
              <>
                <span>{volumeText(row)}</span>
                <span className="text-muted"> @ </span>
                <span>{row.prescription}</span>
                {target !== null && row.prescription !== `${target} ${u}` && (
                  <span className="text-muted">
                    {" "}
                    · {target} {u}
                  </span>
                )}
              </>
            )}
          </div>
        </div>
        <svg
          width="18"
          height="18"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="2"
          strokeLinecap="round"
          strokeLinejoin="round"
          aria-hidden
          className="mt-1 shrink-0 text-muted"
        >
          <path d={open ? "M6 15l6-6 6 6" : "M6 9l6 6 6-6"} />
        </svg>
      </button>

      {open && (
        <div className="mt-2">
          {(row.ramp || row.tempo || row.restTime || row.videoUrl) && (
            <div className="flex flex-wrap gap-x-3 gap-y-1 text-[12px] text-muted-2">
              {row.ramp && <span>{row.ramp}</span>}
              {row.tempo && (
                <span>
                  {t("Tempo")} {row.tempo}
                </span>
              )}
              {row.restTime && (
                <span>
                  {t("Rest")} {row.restTime}
                </span>
              )}
              {row.videoUrl && /^https?:\/\//.test(row.videoUrl) && (
                <a href={row.videoUrl} target="_blank" rel="noreferrer" className="text-accent">
                  {t("Video")}
                </a>
              )}
            </div>
          )}
          {row.coachNotes && <p className="mt-2 whitespace-pre-line text-[13px] italic text-muted">{row.coachNotes}</p>}
          {row.lastTime && (
            <p className="mt-2 text-[12px] tabular-nums text-muted-2">
              {t("Last time · {date}", { date: row.lastTime.date })}:{" "}
              <span className="text-muted">{row.lastTime.sets.map(formatSet).join(" · ")}</span>
            </p>
          )}

          <Label>{t("EFFORT")}</Label>
          <div className="grid grid-cols-2 gap-1 rounded-2xl border border-border bg-surface p-1">
            {(["RPE", "RIR"] as const).map((e) => (
              <button
                key={e}
                type="button"
                onClick={() => setEffort(e)}
                aria-pressed={effort === e}
                className={`h-11 rounded-xl text-[14px] ${
                  effort === e ? "bg-surface-3 font-medium text-foreground" : "text-muted"
                }`}
              >
                {e}
              </button>
            ))}
          </div>

          {timed && <RoundTimer seconds={row.duration!} onRound={roundDone} />}

          <div
            className={`mb-2 mt-4 grid gap-2 text-[11px] tracking-[0.14em] text-muted ${
              timed ? "grid-cols-[1fr_76px_44px]" : "grid-cols-[1fr_60px_60px_44px]"
            }`}
          >
            <span>{timed ? t("TIME") : t("WEIGHT")}</span>
            {!timed && <span className="text-center">{t("REPS")}</span>}
            <span className="text-center">{effort}</span>
            <span />
          </div>
          <div className="space-y-2">
            {Array.from({ length: count }, (_, i) => {
              const log = logOf(i);
              const isExtra = i >= planned;
              return (
                <SetRow
                  key={i}
                  index={i}
                  log={log}
                  load={loadOf(i)}
                  reps={repsOf(i)}
                  duration={row.duration}
                  unit={u}
                  effort={effort}
                  onLog={(patch) => onLog(i, patch)}
                  onTick={() => {
                    onLog(i, log?.done ? { done: false } : asWritten(i));
                    if (!log?.done) rested();
                  }}
                  onPr={log?.done ? () => onLog(i, { pr: !log.pr }) : null}
                  onDrop={
                    isExtra
                      ? () => {
                          if (log) onDrop(i);
                          else setExtra((n) => Math.max(0, n - 1));
                        }
                      : null
                  }
                />
              );
            })}
          </div>
          <div className="mt-1 flex items-center gap-3">
            <button
              type="button"
              onClick={() => setExtra((n) => n + 1)}
              className="h-10 rounded-full pr-2 text-[13px] text-accent active:bg-surface-3"
            >
              + {t("Add set")}
            </button>
            {!timed && <button
              type="button"
              onClick={togglePr}
              disabled={prLogs.length === 0 && !top}
              aria-pressed={prLogs.length > 0}
              title={t("Flag your top set as a personal record")}
              className={`ml-auto flex h-9 items-center gap-1.5 rounded-full px-3 text-[13px] font-semibold disabled:opacity-35 ${
                prLogs.length > 0 ? "bg-pr text-black" : "border border-pr/60 text-pr active:bg-pr/15"
              }`}
            >
              <Trophy size={14} />
              {prLogs.length > 0 ? t("PR!") : t("PR")}
            </button>}
            <span className={`text-[12px] tabular-nums text-muted ${timed ? "ml-auto" : ""}`}>
              {t("{done}/{of} sets", { done: doneLogs.length, of: planned })}
            </span>
          </div>

          <Label>{t("NOTE")}</Label>
          {row.videos ? (
            <RowClips
              token={token}
              rowId={row.id}
              day={day}
              initial={row.videos}
              note={<NotesField value={row.athleteNotes} onCommit={onNotes} />}
              sets={count}
              guessSet={() => doneLogs.reduce<number | null>((last, l) => (last === null || l.setIndex > last ? l.setIndex : last), null)}
            />
          ) : (
            <NotesField value={row.athleteNotes} onCommit={onNotes} />
          )}
        </div>
      )}
    </li>
  );
}

function Label({ children }: { children: React.ReactNode }) {
  return <div className="mb-2 mt-4 text-[11px] tracking-[0.14em] text-muted">{children}</div>;
}

/**
 * One set, in the big fields: weight (with the set's number, or × on an extra set, in
 * front and the unit behind), reps, effort, and a round tick.
 */
function SetRow({
  index,
  log,
  load,
  reps,
  duration,
  unit,
  effort,
  onLog,
  onTick,
  onPr,
  onDrop,
}: {
  index: number;
  log: SetLogData | null;
  load: number | null;
  reps: number | null;
  /** Seconds per set: a timed row logs time rather than weight and reps. */
  duration: number | null;
  unit: string;
  effort: Effort;
  onLog: (patch: SetPatch) => void;
  onTick: () => void;
  /** Flags the set as a PR, or unflags it; null while it isn't done. */
  onPr: (() => void) | null;
  onDrop: (() => void) | null;
}) {
  const done = log?.done ?? false;
  const pr = log?.pr ?? false;
  // Shown in this exercise's scale; saved in it, with the other one cleared.
  const other = effort === "RPE" ? log?.rir : log?.rpe;
  const own = effort === "RPE" ? log?.rpe : log?.rir;
  const shownEffort = own ?? (other === null || other === undefined ? null : round(10 - other));

  const timed = duration !== null;
  return (
    <div className={`grid items-center gap-2 ${timed ? "grid-cols-[1fr_76px_44px]" : "grid-cols-[1fr_60px_60px_44px]"}`}>
      <BigNumber
        value={timed ? (log?.seconds ?? null) : (log?.weight ?? null)}
        placeholder={timed ? duration : load}
        read={timed ? parseDuration : undefined}
        show={timed ? formatDuration : undefined}
        done={done}
        suffix={timed ? undefined : unit}
        pr={pr}
        prefix={
          onDrop ? (
            <button type="button" onClick={onDrop} aria-label={t("Remove set")} className="mr-2 text-[15px] text-muted-2">
              ×
            </button>
          ) : pr || onPr ? (
            <button
              type="button"
              onClick={onPr ?? undefined}
              aria-pressed={pr}
              aria-label={pr ? t("Unflag PR") : t("Flag as PR")}
              className={`-ml-1 mr-1 grid size-6 place-items-center rounded-md text-[12px] tabular-nums ${pr ? "bg-pr/20 text-pr" : "text-muted-2"}`}
            >
              {pr ? <Trophy size={13} /> : index + 1}
            </button>
          ) : (
            <span className="mr-2 text-[12px] tabular-nums text-muted-2">{index + 1}</span>
          )
        }
        label={t(timed ? "Set {n} time" : "Set {n} weight", { n: index + 1 })}
        onCommit={(v) => onLog(timed ? { seconds: v } : { weight: v })}
      />
      {!timed && (
        <BigNumber value={log?.reps ?? null} placeholder={reps} done={done} center label={t("Set {n} reps", { n: index + 1 })} onCommit={(v) => onLog({ reps: v })} />
      )}
      <BigNumber
        value={shownEffort}
        placeholder={null}
        done={done}
        center
        label={t("Set {n} effort", { n: index + 1 })}
        onCommit={(v) => onLog(effort === "RPE" ? { rpe: v, rir: null } : { rir: v, rpe: null })}
      />
      <button
        type="button"
        onClick={onTick}
        aria-pressed={done}
        aria-label={done ? t("Mark set not done") : t("Mark set done")}
        className={`grid h-11 w-11 place-items-center rounded-full border-2 ${
          done ? "border-ok bg-ok text-black" : "border-border text-muted-2"
        }`}
      >
        <Check size={16} />
      </button>
    </div>
  );
}

/** A big field, as typed on a phone: saved when left. */
function BigNumber({
  value,
  placeholder,
  done,
  prefix,
  suffix,
  pr = false,
  center = false,
  label,
  read = parse,
  show = String,
  onCommit,
}: {
  value: number | null;
  placeholder: number | null;
  /** Text to value and back, for a field that isn't a plain number — a time. */
  read?: (text: string) => number | null;
  show?: (value: number) => string;
  done: boolean;
  pr?: boolean;
  prefix?: React.ReactNode;
  suffix?: string;
  center?: boolean;
  /** What a screen reader says for the field: the visible text is just a number. */
  label: string;
  onCommit: (value: number | null) => void;
}) {
  const [draft, setDraft] = useState<string | null>(null);
  const shown = draft ?? (value === null ? "" : show(value));

  function commit() {
    if (draft === null) return;
    const next = read(draft);
    setDraft(null);
    if (next !== value) onCommit(next);
  }

  return (
    <label
      className={`flex h-14 min-w-0 items-center rounded-2xl border focus-within:border-accent ${center ? "px-1" : "px-3"} ${
        pr ? "border-pr/60 bg-pr/10" : done ? "border-ok/40 bg-ok/10" : "border-border bg-surface"
      }`}
    >
      {prefix}
      <input
        type="text"
        inputMode="decimal"
        enterKeyHint="done"
        aria-label={label}
        value={shown}
        placeholder={placeholder === null ? "—" : show(placeholder)}
        onChange={(e) => setDraft(e.target.value)}
        onFocus={(e) => e.currentTarget.select()}
        onBlur={commit}
        onKeyDown={(e) => {
          if (e.key === "Enter") e.currentTarget.blur();
        }}
        className={`min-w-0 flex-1 bg-transparent text-[18px] tabular-nums outline-none placeholder:text-muted-2 ${
          center ? "text-center" : ""
        }`}
      />
      {suffix && <span className="ml-1 text-[14px] text-muted">{suffix}</span>}
    </label>
  );
}

type WakeLock = { release: () => Promise<void> };

/**
 * A round's countdown, for a timed exercise. When it runs out it beeps, buzzes and logs
 * the round on the next set; "Done" logs it early, with the time it took. The screen
 * stays awake while it runs, where the phone allows it.
 */
function RoundTimer({ seconds, onRound }: { seconds: number; onRound: (seconds: number) => void }) {
  const [left, setLeft] = useState(seconds);
  const [running, setRunning] = useState(false);
  const endAt = useRef(0);
  const audio = useRef<AudioContext | null>(null);
  const wake = useRef<WakeLock | null>(null);
  const finish = useRef(onRound);
  useEffect(() => {
    finish.current = onRound;
  });

  function release() {
    void wake.current?.release().catch(() => {});
    wake.current = null;
  }

  useEffect(() => {
    if (!running) return;
    const id = setInterval(() => {
      const ms = endAt.current - Date.now();
      if (ms > 0) return setLeft(Math.ceil(ms / 1000));
      setRunning(false);
      release();
      setLeft(seconds);
      beep(audio.current);
      navigator.vibrate?.([300, 120, 300]);
      finish.current(seconds);
    }, 250);
    return () => clearInterval(id);
  }, [running, seconds]);

  useEffect(() => release, []);

  function start() {
    // Made on the tap: a phone only lets a page make sound that a touch started.
    audio.current = openAudio(audio.current);
    const lock = (navigator as Navigator & { wakeLock?: { request: (type: "screen") => Promise<WakeLock> } }).wakeLock;
    lock
      ?.request("screen")
      .then((w) => {
        wake.current = w;
      })
      .catch(() => {});
    endAt.current = Date.now() + left * 1000;
    setRunning(true);
  }

  function pause() {
    setRunning(false);
    release();
  }

  const button = "h-11 flex-1 rounded-xl text-[14px] font-medium";
  return (
    <div className="mt-4 rounded-2xl border border-border bg-surface p-3">
      <div
        className={`text-center text-[44px] font-semibold leading-none tabular-nums ${running && left <= 10 ? "text-accent" : ""}`}
        aria-live="off"
      >
        {formatDuration(left)}
      </div>
      <div className="mt-3 flex gap-2">
        <button type="button" onClick={running ? pause : start} className={`${button} bg-accent text-white`}>
          {running ? t("Pause") : left === seconds ? t("Start round") : t("Resume")}
        </button>
        {left !== seconds && (
          <button
            type="button"
            onClick={() => {
              pause();
              finish.current(seconds - left);
              setLeft(seconds);
            }}
            className={`${button} border border-border`}
          >
            {t("Done")}
          </button>
        )}
        {left !== seconds && !running && (
          <button type="button" onClick={() => setLeft(seconds)} className={`${button} border border-border text-muted`}>
            {t("Reset")}
          </button>
        )}
      </div>
    </div>
  );
}

/**
 * Rest between sets, along the bottom over the tab bar: counts down from the tick that
 * started it, beeps and buzzes at zero, and goes away. +15 s or Skip while it runs.
 */
function RestTimer({
  endAt,
  audio,
  onEnd,
  onAdd,
}: {
  endAt: number;
  audio: AudioContext | null;
  onEnd: () => void;
  onAdd: (seconds: number) => void;
}) {
  const [left, setLeft] = useState(() => Math.ceil((endAt - Date.now()) / 1000));
  const end = useRef(onEnd);
  useEffect(() => {
    end.current = onEnd;
  });

  useEffect(() => {
    const id = setInterval(() => {
      const ms = endAt - Date.now();
      if (ms > 0) return setLeft(Math.ceil(ms / 1000));
      beep(audio);
      navigator.vibrate?.([300, 120, 300]);
      end.current();
    }, 250);
    return () => clearInterval(id);
  }, [endAt, audio]);

  const button = "h-10 rounded-xl px-3 text-[14px] font-medium";
  return (
    <div className="fixed inset-x-0 bottom-[calc(4rem+env(safe-area-inset-bottom))] z-20 border-t border-border bg-surface/95 backdrop-blur">
      <div className="mx-auto flex max-w-[560px] items-center gap-2 px-4 py-2">
        <span className="text-[11px] tracking-[0.14em] text-muted">{t("REST")}</span>
        <span className={`flex-1 text-[28px] font-semibold tabular-nums ${left <= 10 ? "text-accent" : ""}`}>
          {formatDuration(Math.max(0, left))}
        </span>
        <button type="button" onClick={() => onAdd(15)} className={`${button} border border-border`}>
          +15s
        </button>
        <button type="button" onClick={onEnd} className={`${button} border border-border text-muted`}>
          {t("Skip")}
        </button>
      </div>
    </div>
  );
}

function NotesField({ value, onCommit }: { value: string | null; onCommit: (notes: string) => void }) {
  const [draft, setDraft] = useState<string | null>(null);
  return (
    <textarea
      rows={3}
      value={draft ?? value ?? ""}
      placeholder={t("Add note…")}
      onChange={(e) => setDraft(e.target.value)}
      onBlur={() => {
        if (draft !== null && draft !== (value ?? "")) onCommit(draft);
        setDraft(null);
      }}
      className="h-full w-full resize-none rounded-2xl border border-border bg-surface px-4 py-3 text-[16px] outline-none placeholder:text-muted-2 focus:border-accent"
    />
  );
}

/**
 * The exercise's circle on the timeline: a ring that fills as its sets are ticked, solid
 * with a tick once they all are. Tapping it ticks every set, or unticks them all.
 */
function ProgressRing({ done, of, finished, onClick }: { done: number; of: number; finished: boolean; onClick: () => void }) {
  const r = 12;
  const length = 2 * Math.PI * r;
  const share = of === 0 ? 0 : Math.min(1, done / of);
  return (
    <button
      type="button"
      onClick={onClick}
      aria-pressed={finished}
      aria-label={finished ? t("Mark set not done") : t("Mark set done")}
      title={t("{done}/{of} sets", { done, of })}
      className="absolute left-0 top-0.5 z-10 grid h-7 w-7 place-items-center rounded-full bg-background"
    >
      <svg width="28" height="28" viewBox="0 0 28 28" aria-hidden className="absolute inset-0 -rotate-90">
        <circle cx="14" cy="14" r={r} fill={finished ? "var(--accent)" : "none"} stroke={finished ? "var(--accent)" : "var(--border)"} strokeWidth="2.5" />
        <circle
          cx="14"
          cy="14"
          r={r}
          fill="none"
          stroke="var(--accent)"
          strokeWidth="2.5"
          strokeLinecap="round"
          strokeDasharray={length}
          strokeDashoffset={length * (1 - share)}
          opacity={share === 0 ? 0 : 1}
          className="transition-[stroke-dashoffset] duration-300 ease-out"
        />
      </svg>
      <span className={`relative ${finished ? "text-white" : "text-transparent"}`}>
        <Check size={14} />
      </span>
    </button>
  );
}
