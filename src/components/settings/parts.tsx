"use client";

import { Select as AppSelect } from "@/components/Select";
import { useMemo, useState } from "react";
import { t } from "@/lib/i18n";
import { colorOfTarget, setPref, usePref } from "@/lib/prefs";
import { type CoachSettings, type ProgressionPreset, type SettingsPatch } from "@/lib/settings";



export type Props = { settings: CoachSettings; update: (patch: SettingsPatch) => void };

export function Section({
  id,
  title,
  hint,
  local = false,
  children,
}: {
  id: string;
  title: string;
  hint?: string;
  local?: boolean;
  children: React.ReactNode;
}) {
  return (
    <section id={id} className="mt-[30px] scroll-mt-6 first:mt-0">
      <div className="mb-1 flex items-baseline gap-2">
        <h2 className="text-[14px] font-semibold">{t(title)}</h2>
        {local && <span className="text-[12px] text-muted-2">{t("this computer")}</span>}
        {hint && <span className="text-[12px] text-muted-2">{t(hint)}</span>}
      </div>
      <div className="divide-y divide-line border-b border-line">{children}</div>
    </section>
  );
}

export function Row({
  label: text,
  hint,
  warn = false,
  stacked = false,
  action,
  children,
}: {
  label: string;
  hint?: string;
  warn?: boolean;
  stacked?: boolean;
  action?: React.ReactNode;
  children: React.ReactNode;
}) {
  const head = (
    <div className="min-w-0 flex-1">
      <div className="flex items-center gap-2 text-[13px]">
        {t(text)}
        {action}
      </div>
      {hint && <div className={`mt-0.5 text-[12px] leading-snug ${warn ? "text-warn" : "text-muted-2"}`}>{t(hint)}</div>}
    </div>
  );
  return stacked ? (
    <div className="py-2.5">
      {head}
      <div className="mt-2">{children}</div>
    </div>
  ) : (
    <div className="flex min-h-[38px] items-center gap-3 py-1.5">
      {head}
      {children}
    </div>
  );
}

/** The RPE × reps chart, every cell editable. */
/** Each target with its colour: pick one, or switch it off. */
export function TargetColors({ targets }: { targets: string[] }) {
  const colors = usePref("targetColors");
  const set = (target: string, color: string) => {
    // Stored under the name as the colours already have it, so "squat" and "Squat" stay one.
    const key = Object.keys(colors).find((k) => k.trim().toLowerCase() === target.trim().toLowerCase()) ?? target;
    setPref("targetColors", { ...colors, [key]: color });
  };
  return (
    <div className="flex flex-wrap gap-1.5">
      {targets.map((target) => {
        const color = colorOfTarget(colors, target);
        return (
          <span
            key={target}
            className="flex items-center gap-1.5 rounded-[4px] border border-border py-0.5 pl-1 pr-2 text-[12px]"
          >
            {color ? (
              <input
                type="color"
                value={color}
                onChange={(e) => set(target, e.target.value)}
                className="h-5 w-6 cursor-pointer rounded border-0 bg-transparent"
                title={t("Colour on this computer")}
              />
            ) : (
              <button
                type="button"
                onClick={() => set(target, "#8b8b98")}
                title={t("Give it a colour")}
                className="grid h-5 w-6 place-items-center rounded border border-dashed border-border text-muted-2 hover:text-accent"
              >
                +
              </button>
            )}
            <span className={color ? "" : "text-muted"}>{target}</span>
            {color && (
              <button
                type="button"
                onClick={() => set(target, "")}
                title={t("No colour")}
                className="text-muted-2 hover:text-accent"
              >
                ×
              </button>
            )}
          </span>
        );
      })}
    </div>
  );
}

export function ResetLink({ onClick }: { onClick: () => void }) {
  return (
    <button type="button" onClick={onClick} className="text-[11px] text-muted-2 hover:text-accent">
      {t("reset")}
    </button>
  );
}

export const fieldClass = "field";

export function TextField({
  value,
  onCommit,
  width,
  placeholder,
  list,
}: {
  value: string;
  onCommit: (v: string) => void;
  width: number;
  placeholder?: string;
  list?: string;
}) {
  const [draft, setDraft] = useState(value);
  const [seen, setSeen] = useState(value);
  if (seen !== value) {
    setSeen(value);
    setDraft(value);
  }
  const commit = () => {
    if (draft !== value) onCommit(draft.trim());
  };
  return (
    <input
      value={draft}
      list={list}
      placeholder={placeholder}
      onChange={(e) => setDraft(e.target.value)}
      onBlur={commit}
      onKeyDown={(e) => {
        if (e.key === "Enter") e.currentTarget.blur();
        if (e.key === "Escape") setDraft(value);
      }}
      style={{ width }}
      className={fieldClass}
    />
  );
}

export function NumberField({
  value,
  onCommit,
  width,
  min,
  max,
  step = 1,
  suffix,
  bare = false,
}: {
  value: number;
  onCommit: (v: number | null) => void;
  width: number;
  min?: number;
  max?: number;
  step?: number;
  suffix?: string;
  bare?: boolean;
}) {
  const [draft, setDraft] = useState(String(value));
  const [seen, setSeen] = useState(value);
  if (seen !== value) {
    setSeen(value);
    setDraft(String(value));
  }
  const commit = () => {
    const n = Number(draft.replace(",", "."));
    if (draft.trim() === "" || !Number.isFinite(n)) return setDraft(String(value));
    const clamped = Math.min(max ?? Infinity, Math.max(min ?? -Infinity, n));
    if (clamped !== value) onCommit(clamped);
    setDraft(String(clamped));
  };
  const input = (
    <input
      value={draft}
      inputMode="decimal"
      step={step}
      onChange={(e) => setDraft(e.target.value)}
      onBlur={commit}
      onKeyDown={(e) => {
        if (e.key === "Enter") e.currentTarget.blur();
        if (e.key === "Escape") setDraft(String(value));
      }}
      style={{ width }}
      className={bare ? "bg-transparent px-1 py-1 text-[12px] outline-none" : `${fieldClass} text-right`}
    />
  );
  return suffix ? (
    <span className="flex items-center gap-1.5">
      {input}
      <span className="text-[11px] text-muted-2">{suffix}</span>
    </span>
  ) : (
    input
  );
}

export function Select({
  value,
  options,
  onChange,
}: {
  value: string;
  options: (readonly [string, string] | string[])[];
  onChange: (v: string) => void;
}) {
  return <AppSelect value={value} onChange={onChange} options={options.map(([v, text]) => ({ value: v, label: text }))} className={fieldClass} />;
}

export function Switch({ on, onChange }: { on: boolean; onChange: (on: boolean) => void }) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={on}
      onClick={() => onChange(!on)}
      className={`relative h-4 w-[30px] shrink-0 rounded-full transition-colors ${on ? "bg-accent" : "bg-surface-3"}`}
    >
      <span className={`absolute top-0.5 left-0.5 size-3 rounded-full transition-transform ${on ? "translate-x-3.5 bg-white" : "bg-muted"}`} />
    </button>
  );
}

export function TagList({ values, onChange, placeholder }: { values: string[]; onChange: (v: string[]) => void; placeholder: string }) {
  const [draft, setDraft] = useState("");
  const add = () => {
    const v = draft.trim();
    if (v && !values.includes(v)) onChange([...values, v]);
    setDraft("");
  };
  return (
    <div className="flex flex-wrap items-center gap-1.5">
      {values.map((v, i) => (
        <span key={v} className="flex items-center gap-1 rounded-full border border-border bg-background px-2 py-0.5 text-[12px]">
          {values.length > 1 && i > 0 && (
            <button type="button" title={t("Move left")} onClick={() => onChange(values.map((x, j) => (j === i - 1 ? v : j === i ? values[i - 1] : x)))} className="text-muted-2 hover:text-foreground">
              ‹
            </button>
          )}
          {v}
          <button type="button" title={t("Remove")} onClick={() => onChange(values.filter((x) => x !== v))} className="text-muted-2 hover:text-accent">
            ×
          </button>
        </span>
      ))}
      <input
        value={draft}
        placeholder={placeholder}
        onChange={(e) => setDraft(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Enter" || e.key === ",") {
            e.preventDefault();
            add();
          }
        }}
        onBlur={add}
        className={`${fieldClass} w-[150px]`}
      />
    </div>
  );
}

export function PresetEditor({ presets, onChange }: { presets: ProgressionPreset[]; onChange: (v: ProgressionPreset[]) => void }) {
  const set = (i: number, patch: Partial<ProgressionPreset>) => onChange(presets.map((p, j) => (j === i ? { ...p, ...patch } : p)));
  const fieldNames = useMemo(
    () => [
      ["INTENSITY", t("Intensity")],
      ["REPS", t("Reps")],
      ["SETS", t("Sets")],
      ["LOAD", t("Weight")],
      ["DURATION", t("Time (seconds)")],
    ],
    [],
  );
  return (
    <div className="space-y-1.5">
      <div className="flex gap-1.5 text-[12px] text-muted-2">
        <span className="w-[170px]">{t("Label")}</span>
        <span className="w-[92px]">{t("Field")}</span>
        <span className="w-[62px]">{t("How")}</span>
        <span className="w-[56px]">{t("By")}</span>
        <span className="w-[56px]">{t("Every")}</span>
        <span className="w-[56px]">{t("From wk")}</span>
        <span className="w-[56px]">{t("To wk")}</span>
      </div>
      {presets.map((p, i) => (
        <div key={i} className="flex flex-wrap items-center gap-1.5">
          <TextField value={p.label} width={170} onCommit={(v) => set(i, { label: v || p.label })} />
          <Select value={p.field} options={fieldNames} onChange={(v) => set(i, { field: v as ProgressionPreset["field"] })} />
          <Select
            value={p.op}
            options={[
              ["ADD", "+"],
              ["MULTIPLY", "×"],
            ]}
            onChange={(v) => set(i, { op: v as ProgressionPreset["op"] })}
          />
          <NumberField value={p.amount} step={0.5} width={56} onCommit={(v) => set(i, { amount: v ?? p.amount })} />
          <NumberField value={p.everyWeeks} min={1} width={56} onCommit={(v) => set(i, { everyWeeks: v ?? 1 })} />
          <NumberField value={p.startWeek} min={1} width={56} onCommit={(v) => set(i, { startWeek: v ?? 2 })} />
          <TextField
            value={p.endWeek === null ? "" : String(p.endWeek)}
            placeholder={t("end")}
            width={56}
            onCommit={(v) => set(i, { endWeek: v.trim() === "" || !Number.isFinite(Number(v)) ? null : Math.max(1, Math.round(Number(v))) })}
          />
          <button type="button" onClick={() => onChange(presets.filter((_, j) => j !== i))} className="px-1 text-[13px] text-muted-2 hover:text-accent" title={t("Remove")}>
            ×
          </button>
        </div>
      ))}
      <button
        type="button"
        onClick={() => onChange([...presets, { label: "+1 / week", field: "INTENSITY", op: "ADD", amount: 1, everyWeeks: 1, startWeek: 2, endWeek: null }])}
        className="rounded border border-dashed border-border px-2.5 py-1 text-[12px] text-muted hover:border-accent hover:text-accent"
      >
        + {t("Add preset")}
      </button>
    </div>
  );
}
