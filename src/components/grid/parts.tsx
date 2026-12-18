"use client";

import { type WeekCol, WEEK_COL_LABEL, COLUMN_NAMES, FIND_FIELDS, type FindField, type FindIn, type NavKey, gridLayout, weekDate } from "@/components/grid/helpers";
import { useEffect, useRef, useState, useTransition } from "react";
import type { Tier } from "@prisma/client";
import { addWeek, fillWeekForward, undoFill, deleteWeek, pasteWeek, restoreWeek, setWeekLock, updateBlock, updateBlockMaxes, updateProgram, type FillResult } from "@/app/programming/actions";
import { inputBase, NumberInput, TextInput } from "@/components/cells";
import { MenuOptions } from "@/components/Select";
import { Popover } from "@/components/Popover";
import { Confirm } from "@/components/Confirm";
import { useHistory, type History } from "@/components/history";
import { dayName } from "@/lib/days";
import { weekdayOfDay } from "@/lib/dates";
import { SHELL_MAX_WIDTH } from "@/lib/layout";
import { getPref, resetPref, setPref, usePref, togglePref } from "@/lib/prefs";
import { TIERS } from "@/lib/settings";
import { label as keyLabel, primaryKey } from "@/lib/shortcuts";
import { useContextMenu } from "@/components/ContextMenu";
import { WEEKDAYS, type AthleteData, type BlockData, type DayData } from "@/lib/types";
import { t, tierLabel, weekdayShort } from "@/lib/i18n";

/** Find and replace, over the grid's corner: Enter finds the next, Escape puts it away. */
export function FindBar({
  count,
  onNext,
  onReplace,
  onClose,
}: {
  count: (query: string, where: FindIn) => number;
  onNext: (query: string, where: FindIn) => void;
  onReplace: (query: string, replacement: string, where: FindIn) => void;
  onClose: () => void;
}) {
  const [query, setQuery] = useState("");
  const [replacement, setReplacement] = useState("");
  const [where, setWhere] = useState<FindIn>({ fields: FIND_FIELDS.map(([f]) => f), scope: "phase" });
  const n = count(query, where);
  const chip = (on: boolean) =>
    `h-6 rounded-full border px-2 text-[11px] ${on ? "border-accent/60 bg-accent-soft text-accent" : "border-border text-muted-2 hover:text-foreground"}`;
  const toggle = (f: FindField) =>
    setWhere((w) => {
      const fields = w.fields.includes(f) ? w.fields.filter((x) => x !== f) : [...w.fields, f];
      // Always at least one column to look in.
      return fields.length === 0 ? w : { ...w, fields };
    });
  const field = "h-7 w-[150px] rounded border border-border bg-surface px-2 text-[12px] outline-none focus:border-accent";
  const button = "h-7 rounded border border-border px-2 text-[11px] text-muted hover:border-accent hover:text-accent disabled:opacity-40";
  return (
    <div
      role="search"
      onKeyDown={(e) => {
        if (e.key !== "Escape") return;
        e.stopPropagation();
        onClose();
      }}
      className="absolute top-11 right-6 z-30 flex flex-col gap-1.5 rounded-lg border border-border bg-surface-2 p-1.5 shadow-xl shadow-black/40"
    >
      <div className="flex items-center gap-1.5">
      <input
        autoFocus
        value={query}
        placeholder={t("Find")}
        aria-label={t("Find")}
        onChange={(e) => setQuery(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Enter") onNext(query, where);
        }}
        className={field}
      />
      <input
        value={replacement}
        placeholder={t("Replace with")}
        aria-label={t("Replace with")}
        onChange={(e) => setReplacement(e.target.value)}
        className={field}
      />
      <span className="min-w-[70px] text-center text-[11px] tabular-nums text-muted-2">
        {query.trim() === "" ? "" : t("{n} found", { n })}
      </span>
      <button type="button" disabled={n === 0} onClick={() => onNext(query, where)} className={button}>
        {t("Next")}
      </button>
      <button
        type="button"
        disabled={n === 0}
        onClick={() => onReplace(query, replacement, where)}
        className={button}
      >
        {t("Replace all")}
      </button>
      <button type="button" aria-label={t("Close")} onClick={onClose} className="px-1.5 text-[13px] text-muted-2 hover:text-foreground">
        ×
      </button>
      </div>
      {/* What it looks through: the columns, and this week or the whole phase. */}
      <div className="flex items-center gap-1 px-0.5">
        <span className="mr-1 text-[10px] tracking-[0.12em] text-muted-2">{t("SEARCH IN")}</span>
        {FIND_FIELDS.map(([f, name]) => (
          <button key={f} type="button" aria-pressed={where.fields.includes(f)} onClick={() => toggle(f)} className={chip(where.fields.includes(f))}>
            {t(name)}
          </button>
        ))}
        <span className="mx-1 h-4 w-px bg-border" />
        {(["week", "phase"] as const).map((scope) => (
          <button
            key={scope}
            type="button"
            aria-pressed={where.scope === scope}
            onClick={() => setWhere((w) => ({ ...w, scope }))}
            className={chip(where.scope === scope)}
          >
            {scope === "week" ? t("This week") : t("Whole phase")}
          </button>
        ))}
      </div>
    </div>
  );
}

/** The tier as a numbered badge in its colour; a click opens the tiers, each in theirs. */
export function TierPicker({
  tier,
  offered,
  colorOf,
  onPick,
  className = "",
}: {
  tier: Tier;
  offered: Tier[];
  colorOf: (tier: Tier) => string;
  onPick: (tier: Tier) => void;
  className?: string;
}) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLButtonElement>(null);
  const badge = (t: Tier) => (
    <span
      className="grid h-[18px] w-[18px] shrink-0 place-items-center rounded-[4px] text-[10px] font-semibold text-white"
      style={{ backgroundColor: colorOf(t) }}
    >
      {TIERS.indexOf(t) + 1}
    </span>
  );
  return (
    <>
      <button
        ref={ref}
        type="button"
        title={tierLabel(tier)}
        aria-label={t("Tier")}
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={() => setOpen((o) => !o)}
        className={`shrink-0 rounded-[4px] outline-none focus-visible:ring-1 focus-visible:ring-accent ${className}`}
      >
        {badge(tier)}
      </button>
      <Popover open={open} onClose={() => setOpen(false)} anchorRef={ref} width={176}>
        <MenuOptions
          autoFocus={false}
          value={tier}
          options={offered.map((option) => ({ value: option, label: <>{badge(option)}<span className="truncate">{tierLabel(option)}</span></> }))}
          onPick={(option) => {
            setOpen(false);
            onPick(option);
          }}
          className="-m-1"
        />
      </Popover>
    </>
  );
}

export function focusNav(slot: string) {
  // A field to type in when the cell has one — intensity leads with its type button.
  const el =
    document.querySelector<HTMLElement>(`[data-nav="${slot}"] input`) ??
    document.querySelector<HTMLElement>(`[data-nav="${slot}"] button`);
  el?.focus();
  if (el instanceof HTMLInputElement) el.select();
}


/**
 * The permanent last line of every training day. It looks like a row and navigates
 * like one; focusing any of its cells - by click or by arrow key - creates the row
 * for real and hands the focus to the same column.
 */
export function GhostRow({
  template,
  cols,
  layout,
  slot,
  onEnter,
}: {
  template: string;
  cols: WeekCol[];
  layout: ReturnType<typeof gridLayout>;
  slot: number;
  onEnter: (col: number) => void;
}) {
  // PROGRESSION is a keyboard column only while it shows.
  const start = layout.weekStart;

  function cell(col: number, placeholder: string, align = "text-center") {
    return (
      <input
        readOnly
        value=""
        placeholder={placeholder}
        onFocus={() => onEnter(col)}
        className={`${inputBase} ${align} cursor-text ${col === 1 ? "keep-placeholder" : ""}`}
      />
    );
  }

  return (
    <div
      role="row"
      data-slot={slot}
      className="group grid items-stretch border-t border-dashed border-border opacity-60 focus-within:opacity-100 hover:opacity-100"
      style={{ gridTemplateColumns: template }}
    >
      <StickyCell left={0} width={40} className="grid place-items-center text-[13px] text-muted-2">
        +
      </StickyCell>
      <StickyCell left={40} width={layout.targetW} nav={`${slot}-0`} className="flex items-center pl-2">
        {cell(0, t("target"), "text-left")}
      </StickyCell>
      <StickyCell left={layout.exLeft} width={layout.exW} nav={`${slot}-1`} className="flex items-center">
        {cell(1, t("add exercise"), "text-left")}
      </StickyCell>
      <StickyCell
        left={layout.progLeft}
        width={layout.leftWidth - layout.progLeft}
        nav={start === 3 ? `${slot}-2` : undefined}
        className="flex items-center border-r border-border"
      >
        {start === 3 ? cell(2, "") : null}
      </StickyCell>
      {cols.map((col, k) => (
        <GridCell
          key={col}
          nav={`${slot}-${k + start}`}
          className={k === cols.length - 1 ? "border-r border-border" : ""}
        >
          {cell(k + start, col === "notes" ? t("add note") : "—", col === "notes" ? "text-left" : "text-center")}
        </GridCell>
      ))}
    </div>
  );
}

export function WeekTabs({
  weeks,
  active,
  current,
  blockId,
  onSelect,
  onAdded,
  deleting,
  onDeleting,
  phaseLabel,
  readOnly = false,
}: {
  /** The phase's name, for what a copied week is called on the clipboard. */
  phaseLabel: string;
  /** Weeks only switch: nothing to add, delete or paste. */
  readOnly?: boolean;
  weeks: { id: string; order: number; locked: boolean }[];
  active: number;
  /** The week being trained today, if it is in this phase. */
  current?: number | null;
  blockId: string;
  onSelect: (week: number) => void;
  onAdded: () => void;
  deleting?: number | null;
  onDeleting?: (week: number | null) => void;
}) {
  const [, startTransition] = useTransition();
  const [ownConfirmWeek, setOwnConfirmWeek] = useState<number | null>(null);
  const confirmWeek = deleting !== undefined ? deleting : ownConfirmWeek;
  const setConfirmWeek = onDeleting ?? setOwnConfirmWeek;
  const confirmAnchor = useRef<HTMLButtonElement | null>(null);
  const history = useHistory();
  const strip = useRef<HTMLDivElement>(null);
  const weekMenu = useContextMenu();
  const copied = usePref("clipboard");
  const copiedWeek = copied?.kind === "week" ? copied : null;

  /** Pastes the copied week after `after` (the end when undefined) and opens it. */
  function paste(after?: number) {
    if (!copiedWeek) return;
    const source = copiedWeek.id;
    let order = (after ?? weeks.length) + 1;
    startTransition(async () => {
      order = await pasteWeek(source, blockId, after);
      onSelect(order);
    });
    history.push({
      label: "paste week",
      undo: () => deleteWeek(blockId, order),
      redo: async () => {
        order = await pasteWeek(source, blockId, after);
      },
    });
  }

  function menuFor(e: React.MouseEvent, week: { id: string; order: number; locked: boolean }) {
    const w = week.order;
    weekMenu.open(e, [
      { label: t("Go to week {n}", { n: w }), onSelect: () => onSelect(w), disabled: w === active },
      "divider",
      {
        label: t("Copy week"),
        onSelect: () => setPref("clipboard", { kind: "week", id: week.id, label: `${phaseLabel} · ${t("Week {n}", { n: w })}` }),
      },
      {
        label: copiedWeek ? t("Paste “{name}” after this week", { name: copiedWeek.label }) : t("Paste week after this one"),
        onSelect: () => paste(w),
        disabled: !copiedWeek,
      },
      {
        label: t("Duplicate week"),
        onSelect: () => {
          let order = w + 1;
          startTransition(async () => {
            order = await pasteWeek(week.id, blockId, w);
            onSelect(order);
          });
          history.push({
            label: "duplicate week",
            undo: () => deleteWeek(blockId, order),
            redo: async () => {
              order = await pasteWeek(week.id, blockId, w);
            },
          });
        },
      },
      {
        label: t("Fill later weeks from week {n}", { n: w }),
        onSelect: () => fillWeekUndoable(history, week.id),
        disabled: w === weeks.length,
      },
      "divider",
      {
        label: week.locked ? t("Unlock week {n}", { n: w }) : t("Lock week {n}", { n: w }),
        onSelect: () => {
          const next = !week.locked;
          startTransition(() => {
            void setWeekLock(week.id, next);
          });
          history.push({
            label: next ? t("lock week {n}", { n: w }) : t("unlock week {n}", { n: w }),
            undo: () => setWeekLock(week.id, !next),
            redo: () => setWeekLock(week.id, next),
          });
        },
      },
      "divider",
      { label: t("Delete week {n}…", { n: w }), onSelect: () => setConfirmWeek(w), danger: true, disabled: weeks.length <= 1 },
    ]);
  }

  // Keep the open week in view when the strip is scrolled or a week is added at the end.
  useEffect(() => {
    strip.current
      ?.querySelector<HTMLElement>(`[data-week="${active}"]`)
      ?.scrollIntoView({ block: "nearest", inline: "nearest" });
  }, [active, weeks.length]);

  return (
    <div
      style={{ maxWidth: SHELL_MAX_WIDTH }}
      className="mx-auto flex w-full items-center gap-3 border-b border-border bg-background px-4"
    >
      <div
        ref={strip}
        data-tour="weeks"
        // A mouse wheel only scrolls vertically; turn it sideways here.
        onWheel={(e) => {
          const el = strip.current;
          if (!el || el.scrollWidth <= el.clientWidth || Math.abs(e.deltaX) > Math.abs(e.deltaY)) return;
          el.scrollLeft += e.deltaY;
        }}
        className="flex min-w-0 flex-1 items-center gap-1 overflow-x-auto"
      >
      {weeks.map(({ order: w, locked }) => (
        <div
          key={w}
          data-week={w}
          onContextMenu={readOnly ? undefined : (e) => menuFor(e, weeks.find((x) => x.order === w)!)}
          className={`group/tab flex shrink-0 items-center border-b-2 ${
            w === active ? "border-accent" : "border-transparent"
          }`}
        >
          <button
            type="button"
            onClick={() => onSelect(w)}
            className={`py-2 pl-3 text-[12px] ${
              w === active ? "font-medium text-foreground" : "text-muted hover:text-foreground"
            }`}
          >
            {t("Week {n}", { n: w })}
            {w === current && <span title={t("This week")} className="ml-1.5 inline-block size-1.5 rounded-full bg-accent align-middle" />}
          </button>
          {locked && (
            <span title={t("Week {n} is locked", { n: w })} className="pl-1 text-accent">
              <LockIcon locked size={11} />
            </span>
          )}
          {!readOnly && w === active && (
            <button
              type="button"
              title={t("Week actions")}
              aria-label={t("Week actions")}
              onClick={(e) => menuFor(e, weeks.find((x) => x.order === w)!)}
              className="py-2 pl-1.5 text-[13px] leading-none text-muted-2 hover:text-foreground"
            >
              ⋯
            </button>
          )}
          {!readOnly && weeks.length > 1 && (
            <button
              ref={(el) => {
                if (w === confirmWeek) confirmAnchor.current = el;
              }}
              type="button"
              title={t("Delete week {n}", { n: w })}
              onClick={() => setConfirmWeek(w)}
              className={`px-1.5 py-2 text-[12px] text-muted-2 hover:text-accent focus-visible:opacity-100 ${
                confirmWeek === w ? "opacity-100" : "opacity-0 group-hover/tab:opacity-100"
              }`}
            >
              ×
            </button>
          )}
        </div>
      ))}

      {confirmWeek !== null && weeks.length > 1 && (
        <Popover
          open
          onClose={() => setConfirmWeek(null)}
          anchorRef={confirmAnchor}
          width={220}
        >
          <Confirm
            key={confirmWeek}
            label="Delete this week"
            question={t("Delete week {n}?", { n: confirmWeek })}
            initiallyConfirming
            onConfirm={async () => {
              const target = confirmWeek;
              setConfirmWeek(null);
              onSelect(Math.max(1, target - 1));
              let snapshot = await deleteWeek(blockId, target);
              if (!snapshot) return;
              history.push({
                label: "delete week",
                undo: async () => {
                  if (snapshot) await restoreWeek(blockId, snapshot);
                  onSelect(target);
                },
                redo: async () => {
                  snapshot = await deleteWeek(blockId, target);
                  onSelect(Math.max(1, target - 1));
                },
              });
            }}
          />
        </Popover>
      )}
      {!readOnly && (
      <button
        type="button"
        onContextMenu={(e) =>
          weekMenu.open(e, [
            {
              label: copiedWeek ? t("Paste “{name}” at the end", { name: copiedWeek.label }) : t("Paste week at the end"),
              onSelect: () => paste(),
              disabled: !copiedWeek,
            },
          ])
        }
        onClick={() => {
          onAdded();
          startTransition(() => addWeekUndoable(history, blockId, weeks.length + 1));
        }}
        className="ml-2 shrink-0 whitespace-nowrap px-2 py-2 text-[12px] text-muted hover:text-accent"
      >
        + {t("add week")}
      </button>
      )}
      {!readOnly && active < weeks.length && (
        <button
          type="button"
          title={t("Copy week {n} into every later week, rules stepping on from it", { n: active })}
          onClick={() => {
            const from = weeks.find((x) => x.order === active);
            if (from) fillWeekUndoable(history, from.id);
          }}
          className="shrink-0 whitespace-nowrap px-2 py-2 text-[12px] text-muted hover:text-accent"
        >
          {t("Fill later weeks")}
        </button>
      )}
      </div>

      {weekMenu.menu}
    </div>
  );
}

/** Fills a whole week into every later one as one undoable edit. */
export function fillWeekUndoable(history: History, weekId: string) {
  let done: FillResult | null = null;
  const run = async () => {
    done = await fillWeekForward(weekId);
  };
  void run();
  history.push({
    label: "fill later weeks",
    undo: async () => {
      if (done) await undoFill(done);
    },
    redo: run,
  });
}

/** Adds a week to the end of a phase as one undoable edit; `order` is the number it gets. */
export function addWeekUndoable(history: History, blockId: string, order: number) {
  void addWeek(blockId);
  history.push({ label: "add week", undo: () => deleteWeek(blockId, order), redo: () => addWeek(blockId) });
}

/** The column toggle and undo / redo, beside whichever tab strip is showing. */
export function GridTools() {
  const tightIntensity = usePref("tightIntensity");
  const columns = usePref("columns");
  const hideRestDays = usePref("hideRestDays");
  const wrapNotes = usePref("wrapNotes");
  const columnWidths = usePref("columnWidths");
  const history = useHistory();
  const menu = useContextMenu();
  const mark = (on: boolean) => (on ? "✓" : undefined);
  return (
    <div data-tour="undo" className="flex shrink-0 items-center gap-1">
      <button
        type="button"
        aria-haspopup="menu"
        title={t("Columns")}
        aria-label={t("Columns")}
        onClick={(e) =>
          menu.open(e, [
            ...COLUMN_NAMES.map(([c, name]) => ({
              label: t(name),
              hint: mark(columns[c]),
              onSelect: () => setPref("columns", { ...columns, [c]: !columns[c] }),
            })),
            "divider" as const,
            { label: t("Keep intensity beside reps"), hint: mark(tightIntensity), onSelect: () => togglePref("tightIntensity") },
            { label: t("Hide rest days"), hint: mark(hideRestDays), onSelect: () => togglePref("hideRestDays") },
            { label: t("Wrap long coach notes"), hint: mark(wrapNotes), onSelect: () => togglePref("wrapNotes") },
            {
              label: t("Reset column widths"),
              disabled: Object.keys(columnWidths).length === 0,
              onSelect: () => resetPref("columnWidths"),
            },
          ])
        }
        className="grid size-8 place-items-center rounded-md border border-border text-muted hover:border-accent hover:text-accent"
      >
        <ColumnsIcon tight={tightIntensity} />
      </button>
      {menu.menu}
      <span className="mx-1 h-5 w-px bg-border" />
      <button
        type="button"
        disabled={history.undoLabel === null}
        onClick={history.undo}
        title={history.undoLabel ? `${t("Undo")} ${t(history.undoLabel)} (${keyLabel(primaryKey("undo") ?? "mod+z")})` : t("Nothing to undo")}
        className="grid size-8 place-items-center rounded-md border border-border text-muted hover:border-accent hover:text-accent disabled:opacity-40 disabled:hover:border-border disabled:hover:text-muted"
      >
        <UndoIcon />
      </button>
      <button
        type="button"
        disabled={history.redoLabel === null}
        onClick={history.redo}
        title={history.redoLabel ? `${t("Redo")} ${t(history.redoLabel)} (${keyLabel(primaryKey("redo") ?? "mod+y")})` : t("Nothing to redo")}
        className="grid size-8 place-items-center rounded-md border border-border text-muted hover:border-accent hover:text-accent disabled:opacity-40 disabled:hover:border-border disabled:hover:text-muted"
      >
        <UndoIcon redo />
      </button>
    </div>
  );
}

export function Header({
  template,
  week,
  startDate,
  block,
  athlete,
  weekId,
  locked,
  leftWidth,
  weekSpan,
  layout,
}: {
  layout: ReturnType<typeof gridLayout>;
  leftWidth: number;
  weekSpan: number;
  template: string;
  week: number;
  startDate: string;
  block: BlockData;
  athlete: AthleteData;
  weekId?: string;
  locked: boolean;
}) {
  const [pending, startTransition] = useTransition();
  const history = useHistory();
  const nameInput = "!w-auto min-w-[4ch] max-w-[48%] !px-1 !py-0.5 [field-sizing:content]";
  const unit = athlete.unit === "LB" ? "lb" : "kg";

  function rename(label: string, apply: (name: string) => Promise<unknown>, was: string, next: string) {
    void apply(next);
    history.push({ label, undo: () => apply(was), redo: () => apply(next) });
  }

  /** A drag of a column's right edge: which column, and where the drag and its width began. */
  const resizing = useRef<{ key: NavKey; x: number; w: number } | null>(null);

  /** The strip on a column header's right edge that drags its width; a double-click gives it back. */
  function grip(key: NavKey) {
    return (
      <span
        aria-hidden
        title={t("Drag to resize. Double-click to reset.")}
        onPointerDown={(e) => {
          if (e.button !== 0) return;
          e.preventDefault();
          e.currentTarget.setPointerCapture(e.pointerId);
          resizing.current = { key, x: e.clientX, w: e.currentTarget.parentElement!.getBoundingClientRect().width };
        }}
        onPointerMove={(e) => {
          const drag = resizing.current;
          if (!drag || drag.key !== key) return;
          const w = Math.round(Math.min(480, Math.max(48, drag.w + e.clientX - drag.x)));
          setPref("columnWidths", { ...getPref("columnWidths"), [key]: w });
        }}
        onPointerUp={() => {
          resizing.current = null;
        }}
        onDoubleClick={() => {
          const rest = { ...getPref("columnWidths") };
          delete rest[key];
          setPref("columnWidths", rest);
        }}
        className="absolute top-0 right-0 bottom-0 z-10 w-1.5 cursor-col-resize hover:bg-accent/40"
      />
    );
  }

  function lock(next: boolean) {
    if (!weekId) return;
    startTransition(() => {
      void setWeekLock(weekId, next);
    });
    history.push({
      label: next ? t("lock week {n}", { n: week }) : t("unlock week {n}", { n: week }),
      undo: () => setWeekLock(weekId, !next),
      redo: () => setWeekLock(weekId, next),
    });
  }

  return (
    <div className="sticky top-0 z-20 border-b border-border bg-background">
     <div className="grid" style={{ gridTemplateColumns: template }}>
      <StickyCell role="none" left={0} width={leftWidth} span={4} className="flex items-center gap-1 px-3 py-1.5">
        <span data-tour="names" className="flex min-w-0 flex-1 items-center gap-1">
        {/* data-focus: where the palette's rename commands put the caret. */}
        <span data-focus="program-name" className="contents">
        <TextInput
          value={block.program.name}
          placeholder={t("Program")}
          className={`${nameInput} font-medium`}
          valid={(v) => v.trim() !== ""}
          onCommit={(v) => {
            if (v === null) return;
            rename(
              "rename program",
              (name) => updateProgram(block.program.id, { name }),
              block.program.name,
              v,
            );
          }}
        />
        </span>
        <span className="text-[11px] text-muted-2">–</span>
        <span data-focus="phase-name" className="contents">
        <TextInput
          value={block.phase}
          placeholder={t("Phase")}
          className={`${nameInput} text-muted`}
          valid={(v) => v.trim() !== ""}
          onCommit={(v) => {
            if (v === null) return;
            rename("rename phase", (phase) => updateBlock(block.id, { phase }), block.phase, v);
          }}
        />
        </span>
        </span>
        {weekId && (
          <button
            type="button"
            data-tour="lock"
            disabled={pending}
            onClick={() => lock(!locked)}
            title={
              locked
                ? t("Week {n} is locked, so progressions skip it. Click to unlock.", { n: week })
                : t("Lock week {n} so progressions leave it alone", { n: week })
            }
            className={`flex shrink-0 items-center gap-1 rounded px-1.5 py-0.5 text-[11px] hover:bg-surface-3 disabled:opacity-60 ${
              locked ? "text-accent" : "text-muted-2 hover:text-foreground"
            }`}
          >
            <LockIcon locked={locked} size={12} />
            {locked ? t("Locked") : t("Lock week")}
          </button>
        )}
      </StickyCell>
      <div
        className="flex items-center gap-2 border-r border-l border-border px-3 py-1.5"
        style={{ gridColumn: `span ${weekSpan}` }}
      >
        <span className="text-[12px] font-semibold">{t("Week {n}", { n: week })}</span>
        <span className="text-[11px] text-muted-2">{weekDate(startDate, week)}</span>

        <div
          data-tour="maxes"
          className="ml-auto flex items-center gap-1"
          title={t("This phase's 1RMs. Every target weight comes off these; other phases keep their own.")}
        >
          <span className="mr-1 text-[11px] tracking-[0.14em] text-muted-2">1RM</span>
          {MAX_FIELDS.map(({ key, label }) => (
            <label key={key} data-focus={`max-${key}`} className="flex items-center rounded border border-border pl-1.5">
              <span className="text-[11px] text-muted-2">{label}</span>
              <NumberInput
                value={block[key]}
                placeholder={athlete[key] === null ? "—" : String(athlete[key])}
                className="!w-[54px] !py-0.5 font-medium"
                onCommit={(v) => {
                  const was = block[key];
                  void updateBlockMaxes(block.id, { [key]: v });
                  history.push({
                    label: `${label} 1RM`,
                    undo: () => updateBlockMaxes(block.id, { [key]: was }),
                    redo: () => updateBlockMaxes(block.id, { [key]: v }),
                  });
                }}
              />
            </label>
          ))}
          <span className="text-[11px] text-muted-2">{unit}</span>
        </div>
      </div>
     </div>
      {/* The columns, named once for every day below. */}
      <div
        role="row"
        className="grid items-stretch border-t border-border text-[11px] tracking-[0.12em] text-muted-2"
        style={{ gridTemplateColumns: template }}
      >
        <StickyCell role="columnheader" left={0} width={40} className="px-2 py-1.5">
          #
        </StickyCell>
        <StickyCell role="columnheader" left={40} width={layout.targetW} className="px-2 py-1.5">
          <span data-col-head={0}>{t("TARGET")}</span>
          {grip("target")}
        </StickyCell>
        <StickyCell role="columnheader" left={layout.exLeft} width={layout.exW} className="px-2 py-1.5">
          <span data-col-head={1}>{t("EXERCISE")}</span>
          {grip("exercise")}
        </StickyCell>
        <StickyCell
          role="columnheader"
          left={layout.progLeft}
          width={leftWidth - layout.progLeft}
          className={`overflow-hidden border-r border-border ${layout.showProgression ? "px-2 py-1.5" : ""}`}
        >
          {layout.showProgression && <span data-col-head={2}>{t("PROGRESSION")}</span>}
          {layout.showProgression && grip("progression")}
        </StickyCell>
        {layout.cols.map((col, k) => (
          <div
            key={col}
            role="columnheader"
            data-col-head={k + layout.weekStart}
            className={`relative flex items-center bg-surface px-2 py-1.5 ${col === "notes" || col === "video" ? "justify-start" : "justify-center"} ${
              k === layout.cols.length - 1 ? "border-r border-border" : ""
            }`}
          >
            {t(WEEK_COL_LABEL[col])}
            {col === "load" ? ` (${unit})` : ""}
            {grip(col)}
          </div>
        ))}
      </div>
    </div>
  );
}

export const MAX_FIELDS = [
  { key: "squat1RM", label: "SQ" },
  { key: "bench1RM", label: "BP" },
  { key: "dead1RM", label: "DL" },
] as const;

/** A curved arrow back (or, mirrored, forward) — the usual undo/redo glyph. */
export function UndoIcon({ redo = false }: { redo?: boolean }) {
  return (
    <svg
      viewBox="0 0 16 16"
      className={`size-4 ${redo ? "-scale-x-100" : ""}`}
      fill="none"
      stroke="currentColor"
      strokeWidth="1.6"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <path d="M5.5 3.5 2.5 6.5l3 3" />
      <path d="M2.5 6.5h7a4 4 0 0 1 0 8H7" />
    </svg>
  );
}

/** Four columns, the third either stretched wide or held narrow. */
export function ColumnsIcon({ tight }: { tight: boolean }) {
  return (
    <svg viewBox="0 0 16 16" className="size-4" fill="none" stroke="currentColor" strokeWidth="1.4">
      <rect x="1.5" y="3" width="13" height="10" rx="1.5" />
      {tight ? (
        <path d="M4 3v10M6.5 3v10M9.5 3v10" />
      ) : (
        <path d="M3.5 3v10M5.5 3v10M11 3v10" />
      )}
    </svg>
  );
}

export function LockIcon({ locked, size }: { locked: boolean; size: number }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={2.2}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden
    >
      <rect x="4" y="11" width="16" height="10" rx="2" />
      <path d={locked ? "M8 11V7a4 4 0 0 1 8 0v4" : "M8 11V7a4 4 0 0 1 7.5-2"} />
    </svg>
  );
}

/**
 * With rest days hidden, the week at a glance: every day as a chip. A training day
 * scrolls to its session; a rest day becomes a training day on click.
 */
export function DayStrip({
  days,
  startDate,
  onTrain,
}: {
  days: DayData[];
  startDate: string;
  onTrain: (day: DayData) => void;
}) {
  return (
    <div className="sticky left-0 flex w-fit flex-wrap items-center gap-1 px-4 pt-3">
      {days.map((day) => {
        const weekday = weekdayShort(weekdayOfDay(startDate, day.index));
        return (
          <button
            key={day.id}
            type="button"
            title={
              day.rest
                ? t("{day} is a rest day. Click to train on it", { day: t(WEEKDAYS[weekdayOfDay(startDate, day.index)]) })
                : t("Go to {name}", { name: day.label })
            }
            onClick={() =>
              day.rest
                ? onTrain(day)
                : document.getElementById(`day-${day.id}`)?.scrollIntoView({ block: "start", behavior: "smooth" })
            }
            className={`flex min-w-[64px] flex-col items-start rounded-md border px-2 py-1 text-left ${
              day.rest
                ? "border-dashed border-border text-muted-2 hover:border-accent hover:text-accent"
                : "border-border bg-surface text-foreground hover:border-accent/60"
            }`}
          >
            <span className="text-[10px] tracking-[0.12em] uppercase">{weekday}</span>
            <span className="max-w-[110px] truncate text-[11px]">{day.rest ? `+ ${dayName(day)}` : day.label}</span>
          </button>
        );
      })}
    </div>
  );
}

export function GridCell({
  children,
  className = "",
  nav,
  tour,
  title,
}: {
  children: React.ReactNode;
  className?: string;
  nav?: string;
  tour?: string;
  title?: string;
}) {
  return (
    <div role="gridcell" data-nav={nav} data-tour={tour} title={title} className={`flex items-center ${className}`}>
      {children}
    </div>
  );
}

export function StickyCell({
  children,
  left,
  width,
  span = 1,
  className = "",
  nav,
  tour,
  tinted = false,
  role = "gridcell",
}: {
  role?: string;
  children?: React.ReactNode;
  left: number;
  width: number;
  span?: number;
  className?: string;
  nav?: string;
  tour?: string;
  /** Carries its row's --tint, over an opaque ground so the sheet can scroll beneath it. */
  tinted?: boolean;
}) {
  return (
    <div
      role={role}
      data-nav={nav}
      data-tour={tour}
      className={`sticky z-10 ${tinted ? "bg-[color-mix(in_srgb,var(--tint)_9%,var(--surface))]" : "bg-surface"} ${className}`}
      style={{ left, width, gridColumn: `span ${span}` }}
    >
      {children}
    </div>
  );
}
