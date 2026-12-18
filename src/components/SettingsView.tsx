"use client";

import { Section, Row, TargetColors, ResetLink, TextField, NumberField, Select, Switch, TagList, PresetEditor, type Props } from "@/components/settings/parts";
import { Account, SignInSecurity, Coaches } from "@/components/settings/account";
import { AthleteApp } from "@/components/settings/athlete-app";
import { RpeChartEditor } from "@/components/RpeChartEditor";
import { useRouter } from "next/navigation";
import { useEffect, useState, useTransition } from "react";
import type { IntensityType, MeetLift, Tier } from "@prisma/client";
import { checkBackupFolder, resetSetting } from "@/app/settings/actions";
import { accountStatus } from "@/app/settings/cloud-actions";
import { useSettings } from "@/components/SettingsProvider";
import { EXERCISE_CATALOG } from "@/lib/exercises";
import { plural, t, tierLabel, weekdayShort } from "@/lib/i18n";
import { pickFile, restoreBackup, type RestoreStatus } from "@/lib/pick-file";
import { PREF_DEFAULTS, resetPref, setPref, usePref, type Column } from "@/lib/prefs";
import { DEFAULTS, TIERS, type CoachSettings, type CustomExercise } from "@/lib/settings";
import { KeybindingsEditor } from "@/components/KeybindingsEditor";
import { SETTINGS_SECTIONS as SECTIONS } from "@/lib/settings-sections";
import { SPEC_BY_ID } from "@/lib/shortcuts";
import { WEEKDAYS } from "@/lib/types";


/**
 * Everything the coach can set, in one page. Most of it travels with their data; the
 * sections marked "this computer" only change how Topset looks here.
 */
export function SettingsView({ coachName }: { coachName: string }) {
  const { settings, update, saving } = useSettings();
  // The Coaches page is the admin's alone.
  const [admin, setAdmin] = useState(false);
  useEffect(() => {
    let live = true;
    accountStatus().then((s) => live && setAdmin(Boolean(s.signedIn?.isAdmin)));
    return () => {
      live = false;
    };
  }, []);

  return (
    <div className="w-full px-7 py-[22px]">
      <header className="flex items-baseline gap-3">
        <h1 className="text-[20px] font-semibold">{t("Settings")}</h1>
        <span className="text-[13px] text-muted-2">{saving ? t("Saving…") : t("Changes save by themselves")}</span>
      </header>
      <div className="mt-[18px] flex gap-12">
      <nav className="sticky top-6 hidden h-fit w-[180px] shrink-0 lg:block">
        <ul>
          {SECTIONS.filter((s) => !("admin" in s) || admin).map((s, i, shown) => (
            <li key={s.id}>
              {s.group !== shown[i - 1]?.group && (
                <div className={`text-[12px] font-semibold ${i ? "mt-3.5" : ""} mb-0.5`}>{t(s.group)}</div>
              )}
              <a
                href={`#${s.id}`}
                className="block py-1 text-[13px] text-muted hover:text-foreground"
              >
                {t(s.title)}
              </a>
            </li>
          ))}
        </ul>
      </nav>

      <div className="min-w-0 max-w-[760px] flex-1 pb-24">
        <Account name={coachName} settings={settings} update={update} />
        <Units settings={settings} update={update} />
        <Programming settings={settings} update={update} />
        <Calendar settings={settings} update={update} />
        <Exercises settings={settings} update={update} />
        <Tracking settings={settings} update={update} />
        <Exports settings={settings} update={update} />
        <View />
        <Keyboard />
        <AthleteApp settings={settings} update={update} />
        <SignInSecurity />
        {admin && <Coaches />}
        <Data settings={settings} update={update} />
      </div>
      </div>
    </div>
  );
}


// ---------------------------------------------------------------------------------------
// Sections

function Units({ settings, update }: Props) {
  return (
    <Section id="units" title="Units and numbers">
      <Row label="Unit for new athletes">
        <Select
          value={settings.defaultUnit}
          options={[
            ["KG", "kg"],
            ["LB", "lb"],
          ]}
          onChange={(v) => update({ defaultUnit: v as CoachSettings["defaultUnit"] })}
        />
      </Row>
      <Row label="Round kg loads to">
        <Select
          value={String(settings.roundKg)}
          options={["0.5", "1", "1.25", "2.5", "5"].map((v) => [v, `${v} kg`])}
          onChange={(v) => update({ roundKg: Number(v) })}
        />
      </Row>
      <Row label="Round lb loads to">
        <Select
          value={String(settings.roundLb)}
          options={["1", "2.5", "5", "10"].map((v) => [v, `${v} lb`])}
          onChange={(v) => update({ roundLb: Number(v) })}
        />
      </Row>
      <Row label="Estimated 1RM from">
        <Select
          value={settings.e1rmFormula}
          options={[
            ["rpe", t("RPE chart")],
            ["epley", "Epley"],
            ["brzycki", "Brzycki"],
          ]}
          onChange={(v) => update({ e1rmFormula: v as CoachSettings["e1rmFormula"] })}
        />
      </Row>
      <Row label="Decimals for % and RPE">
        <Select
          value={String(settings.decimals)}
          options={["0", "1", "2"].map((v) => [v, v])}
          onChange={(v) => update({ decimals: Number(v) })}
        />
      </Row>
      <Row
        label="RPE chart"
        stacked
        action={<ResetLink onClick={() => update({ rpeTable: DEFAULTS.rpeTable })} />}
      >
        <RpeChartEditor table={settings.rpeTable} base={DEFAULTS.rpeTable} onChange={(rpeTable) => update({ rpeTable })} />
      </Row>
    </Section>
  );
}

function Programming({ settings, update }: Props) {
  const tierColors = usePref("tierColors");
  const row = settings.newRow;
  const setRow = (patch: Partial<CoachSettings["newRow"]>) => update({ newRow: { ...row, ...patch } });

  return (
    <Section id="programming" title="Programming defaults">
      <Row label="A new row starts as" stacked>
        <div className="flex flex-wrap items-center gap-1.5">
          <Select
            value={row.tier}
            options={TIERS.map((tier) => [tier, tierLabel(tier)])}
            onChange={(v) => setRow({ tier: v as Tier })}
          />
          <TextField value={row.target} onCommit={(v) => setRow({ target: v || "General" })} width={120} list="settings-targets" />
          <NumberField value={row.sets} onCommit={(v) => setRow({ sets: v ?? 3 })} width={52} suffix={t("sets")} />
          <NumberField value={row.reps} onCommit={(v) => setRow({ reps: v ?? 8 })} width={52} suffix={t("reps")} />
          <Select
            value={row.intensityType}
            options={(["RPE", "RIR", "PERCENT", "WEIGHT"] as IntensityType[]).map((v) => [v, v === "PERCENT" ? "%" : v === "WEIGHT" ? t("Weight") : v])}
            onChange={(v) => setRow({ intensityType: v as IntensityType })}
          />
          <NumberField value={row.intensity} step={0.5} onCommit={(v) => setRow({ intensity: v ?? 7 })} width={60} />
        </div>
        <datalist id="settings-targets">
          {settings.targets.map((target) => (
            <option key={target} value={target} />
          ))}
        </datalist>
      </Row>
      <Row
        label="Carry edits into later weeks"
      >
        <Switch on={settings.syncWeeks} onChange={(v) => update({ syncWeeks: v })} />
      </Row>
      <Row
        label="Apply progression rules automatically"
      >
        <Switch on={settings.autoRules} onChange={(v) => update({ autoRules: v })} />
      </Row>
      <Row label="Phases in a new program">
        <NumberField value={settings.programPhases} min={1} max={12} onCommit={(v) => update({ programPhases: v ?? 1 })} width={60} />
      </Row>
      <Row label="Weeks in a new program">
        <NumberField value={settings.programWeeks} min={1} max={52} onCommit={(v) => update({ programWeeks: v ?? 4 })} width={60} />
      </Row>
      <Row label="Weeks in a new phase">
        <NumberField value={settings.phaseWeeks} min={1} max={52} onCommit={(v) => update({ phaseWeeks: v ?? 4 })} width={60} />
      </Row>
      <Row label="Phase names, in order" stacked>
        <TagList values={settings.phaseNames} onChange={(v) => update({ phaseNames: v })} placeholder={t("Add a phase name")} />
      </Row>
      <Row label="Training days in a new program" stacked>
        <div className="flex flex-wrap gap-1">
          {WEEKDAYS.map((day, i) => {
            const on = settings.trainingDays.includes(i);
            return (
              <button
                key={day}
                type="button"
                onClick={() =>
                  update({
                    trainingDays: on
                      ? settings.trainingDays.filter((d) => d !== i)
                      : [...settings.trainingDays, i].sort((a, b) => a - b),
                  })
                }
                className={`rounded-[4px] border px-2.5 py-1 text-[12px] ${
                  on ? "border-accent/60 bg-accent-soft text-accent" : "border-border text-muted hover:text-foreground"
                }`}
              >
                {weekdayShort(i)}
              </button>
            );
          })}
        </div>
      </Row>
      <Row label="Name training days">
        <Select
          value={settings.dayNaming}
          options={[
            ["session", t("Session 1, Session 2…")],
            ["day", t("Day 1, Day 2…")],
            ["weekday", t("Monday, Wednesday…")],
          ]}
          onChange={(v) => update({ dayNaming: v as CoachSettings["dayNaming"] })}
        />
      </Row>
      <Row label="Call rest days">
        <TextField value={settings.restName} onCommit={(v) => update({ restName: v || "Rest" })} width={140} />
      </Row>
      <Row label="Tiers" stacked>
        <div className="space-y-1.5">
          {TIERS.map((tier) => (
            <div key={tier} className="flex items-center gap-2">
              <input
                type="color"
                value={tierColors[tier]}
                onChange={(e) => setPref("tierColors", { ...tierColors, [tier]: e.target.value })}
                className="h-7 w-9 cursor-pointer rounded border border-border bg-transparent"
                title={t("Colour on this computer")}
              />
              <TextField
                value={settings.tiers[tier].label}
                onCommit={(v) => update({ tiers: { ...settings.tiers, [tier]: { ...settings.tiers[tier], label: v || DEFAULTS.tiers[tier].label } } })}
                width={160}
              />
              <Switch
                on={settings.tiers[tier].show}
                onChange={(show) => update({ tiers: { ...settings.tiers, [tier]: { ...settings.tiers[tier], show } } })}
              />
              <span className="text-[11px] text-muted-2">{settings.tiers[tier].show ? t("offered") : t("hidden")}</span>
            </div>
          ))}
        </div>
      </Row>
      <Row label="Targets" stacked>
        <TagList values={settings.targets} onChange={(v) => update({ targets: v })} placeholder={t("Add a target")} />
      </Row>
      <Row
        label="Variations are trained at"
      >
        <NumberField
          value={settings.variationPercent}
          min={1}
          max={200}
          step={0.5}
          onCommit={(v) => update({ variationPercent: v ?? 90 })}
          width={60}
          suffix="%"
        />
      </Row>
      <Row
        label="Target colours"
        stacked
        action={<ResetLink onClick={() => setPref("targetColors", PREF_DEFAULTS.targetColors)} />}
      >
        <TargetColors targets={settings.targets} />
      </Row>
      <Row
        label="Progression presets"
        stacked
        action={<ResetLink onClick={() => update({ progressionPresets: DEFAULTS.progressionPresets })} />}
      >
        <PresetEditor presets={settings.progressionPresets} onChange={(v) => update({ progressionPresets: v })} />
      </Row>
    </Section>
  );
}

function Calendar({ settings, update }: Props) {
  return (
    <Section id="calendar" title="Calendar and dates">
      <Row label="First day of the week">
        <Select
          value={String(settings.weekStart)}
          options={WEEKDAYS.map((d, i) => [String(i), t(d)])}
          onChange={(v) => update({ weekStart: Number(v) })}
        />
      </Row>
      <Row label="Programs and phases start on it">
        <Switch on={settings.snapStart} onChange={(v) => update({ snapStart: v })} />
      </Row>
      <Row label="Date format">
        <Select
          value={settings.dateFormat}
          options={[
            ["dd/mm/yyyy", "21/09/2026"],
            ["d-mmm", "21 Sept"],
            ["dd/mm", "21/09"],
            ["mm/dd", "09/21"],
          ]}
          onChange={(v) => update({ dateFormat: v as CoachSettings["dateFormat"] })}
        />
      </Row>
    </Section>
  );
}

function Exercises({ settings, update }: Props) {
  const [query, setQuery] = useState("");
  const custom = settings.customExercises;
  const setCustom = (list: CustomExercise[]) => update({ customExercises: list });
  const hidden = new Set(settings.hiddenExercises.map((n) => n.toLowerCase()));
  const builtIns = EXERCISE_CATALOG.filter((e) => e.name.toLowerCase().includes(query.trim().toLowerCase()));

  return (
    <Section id="exercises" title="Exercises">
      <Row
        label="Your exercises"
        stacked
      >
        <div className="space-y-1.5">
          {custom.map((e, i) => (
            <div key={i} className="flex flex-wrap items-center gap-1.5">
              <TextField value={e.name} placeholder={t("Name")} width={170} onCommit={(v) => setCustom(custom.map((x, j) => (j === i ? { ...x, name: v } : x)))} />
              <TextField value={e.target} placeholder={t("Target")} width={110} list="settings-targets" onCommit={(v) => setCustom(custom.map((x, j) => (j === i ? { ...x, target: v || "General" } : x)))} />
              <Select value={e.tier} options={TIERS.map((tier) => [tier, tierLabel(tier)])} onChange={(v) => setCustom(custom.map((x, j) => (j === i ? { ...x, tier: v as Tier } : x)))} />
              <TextField
                value={e.aliases.join(", ")}
                placeholder={t("Aliases, comma separated")}
                width={180}
                onCommit={(v) =>
                  setCustom(custom.map((x, j) => (j === i ? { ...x, aliases: v.split(",").map((a) => a.trim()).filter(Boolean) } : x)))
                }
              />
              <button type="button" onClick={() => setCustom(custom.filter((_, j) => j !== i))} className="px-1 text-[13px] text-muted-2 hover:text-accent" title={t("Remove")}>
                ×
              </button>
            </div>
          ))}
          <button
            type="button"
            onClick={() => setCustom([...custom, { name: "", target: "General", tier: "ACCESSORY", aliases: [] }])}
            className="rounded border border-dashed border-border px-2.5 py-1 text-[12px] text-muted hover:border-accent hover:text-accent"
          >
            + {t("Add exercise")}
          </button>
        </div>
      </Row>
      <Row label="Built-in exercises" stacked>
        <input
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder={t("Search")}
          className="mb-2 w-[220px] rounded border border-border bg-background px-2 py-1 text-[12px] outline-none focus:ring-1 focus:ring-accent/60"
        />
        <div className="grid max-h-[260px] grid-cols-1 gap-x-4 overflow-auto sm:grid-cols-2">
          {builtIns.map((e) => {
            const off = hidden.has(e.name.toLowerCase());
            return (
              <label key={e.name} className="flex cursor-pointer items-center gap-2 py-0.5 text-[12px]">
                <input
                  type="checkbox"
                  checked={!off}
                  onChange={() =>
                    update({
                      hiddenExercises: off
                        ? settings.hiddenExercises.filter((n) => n.toLowerCase() !== e.name.toLowerCase())
                        : [...settings.hiddenExercises, e.name],
                    })
                  }
                  className="accent-[color:var(--accent)]"
                />
                <span className={off ? "text-muted-2 line-through" : ""}>{e.name}</span>
                <span className="text-[11px] text-muted-2">{e.target}</span>
              </label>
            );
          })}
        </div>
      </Row>
    </Section>
  );
}

function View() {
  const tight = usePref("tightIntensity");
  const density = usePref("density");
  const columns = usePref("columns");
  const hideRest = usePref("hideRestDays");
  const wrapNotes = usePref("wrapNotes");
  const columnWidths = usePref("columnWidths");
  const fontSize = usePref("fontSize");
  const theme = usePref("theme");
  const accent = usePref("accent");

  const COLUMN_LABEL: Record<Column, string> = {
    progression: "Progression",
    notes: "Coach notes",
    time: "Time per set",
    weight: "Weight",
    tempo: "Tempo",
    rest: "Rest time",
    video: "Video link",
  };

  return (
    <Section id="view" title="Grid and view" local>
      <Row label="Keep intensity beside reps">
        <Switch on={tight} onChange={(v) => setPref("tightIntensity", v)} />
      </Row>
      <Row label="Row spacing">
        <Select
          value={density}
          options={[
            ["comfortable", t("Comfortable")],
            ["compact", t("Compact")],
          ]}
          onChange={(v) => setPref("density", v as typeof density)}
        />
      </Row>
      <Row label="Columns" stacked>
        <div className="flex flex-wrap gap-3">
          {(Object.keys(COLUMN_LABEL) as Column[]).map((c) => (
            <label key={c} className="flex items-center gap-2 text-[12px]">
              <Switch on={columns[c]} onChange={(v) => setPref("columns", { ...columns, [c]: v })} />
              {t(COLUMN_LABEL[c])}
            </label>
          ))}
        </div>
      </Row>
      <Row label="Hide rest days">
        <Switch on={hideRest} onChange={(v) => setPref("hideRestDays", v)} />
      </Row>
      <Row label="Wrap long coach notes">
        <Switch on={wrapNotes} onChange={(v) => setPref("wrapNotes", v)} />
      </Row>
      <Row label="Column widths" hint="Drag the edge of a column's name in the grid to resize it.">
        <button
          type="button"
          disabled={Object.keys(columnWidths).length === 0}
          onClick={() => resetPref("columnWidths")}
          className="rounded-[4px] border border-border px-3 py-1 text-[12px] text-muted hover:border-accent hover:text-accent disabled:opacity-40 disabled:hover:border-border disabled:hover:text-muted"
        >
          {t("Reset column widths")}
        </button>
      </Row>
      <Row label="Text size">
        <Select
          value={fontSize}
          options={[
            ["small", t("Small")],
            ["medium", t("Medium")],
            ["large", t("Large")],
          ]}
          onChange={(v) => setPref("fontSize", v as typeof fontSize)}
        />
      </Row>
      <Row label="Theme">
        <Select
          value={theme}
          options={[
            ["dark", t("Dark")],
            ["light", t("Light")],
            ["system", t("Match system")],
          ]}
          onChange={(v) => setPref("theme", v as typeof theme)}
        />
      </Row>
      <Row label="Accent colour" action={accent !== PREF_DEFAULTS.accent ? <ResetLink onClick={() => resetPref("accent")} /> : undefined}>
        <input
          type="color"
          value={accent}
          onChange={(e) => setPref("accent", e.target.value)}
          className="h-7 w-12 cursor-pointer rounded border border-border bg-transparent"
        />
      </Row>
    </Section>
  );
}

function Keyboard() {
  const pinned = usePref("pinnedCommands");
  const titles = usePref("keybindingTitles");
  const titleOf = (id: string) => {
    const spec = SPEC_BY_ID.get(id);
    return spec ? t(spec.title) : (titles[id] ?? id);
  };

  return (
    <Section
      id="keyboard"
      title="Keyboard"
      local
    >
      <KeybindingsEditor />
      <Row label="Pinned commands" hint="Pin with the ☆ next to any command in the Ctrl+K palette." stacked>
        {pinned.length === 0 ? (
          <span className="text-[12px] text-muted-2">{t("None yet.")}</span>
        ) : (
          <div className="flex flex-wrap gap-1.5">
            {pinned.map((id) => (
              <span key={id} className="flex items-center gap-1 rounded-full border border-border px-2 py-0.5 text-[12px]">
                {titleOf(id)}
                <button type="button" onClick={() => setPref("pinnedCommands", pinned.filter((p) => p !== id))} className="text-muted-2 hover:text-accent">
                  ×
                </button>
              </span>
            ))}
          </div>
        )}
      </Row>
    </Section>
  );
}

/** Exports draw the logo at most 44 pt tall; this many pixels is still sharp in print. */
const LOGO_MAX_PX = 220;

/**
 * The logo scaled down to what exports can use: a full-size image would weigh down every
 * sync of it and every export that reads it.
 */
async function shrinkLogo(file: File): Promise<Blob> {
  try {
    const bitmap = await createImageBitmap(file);
    const scale = Math.min(1, LOGO_MAX_PX / bitmap.height, (LOGO_MAX_PX * 4) / bitmap.width);
    if (scale === 1) return file;
    const canvas = document.createElement("canvas");
    canvas.width = Math.round(bitmap.width * scale);
    canvas.height = Math.round(bitmap.height * scale);
    canvas.getContext("2d")!.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, file.type, 0.9));
    return blob && blob.size < file.size ? blob : file;
  } catch {
    return file;
  }
}

function Exports({ settings, update }: Props) {
  const b = settings.branding;
  const setBrand = (patch: Partial<CoachSettings["branding"]>) => update({ branding: { ...b, ...patch } });
  const [logoError, setLogoError] = useState<string | null>(null);
  // Bumped after every upload, so the preview doesn't show the old image from cache.
  const [logoVersion, setLogoVersion] = useState(0);
  const router = useRouter();
  const cols = settings.exportColumns;

  /** Uploads straight to /api/logo — the image never travels with the settings. */
  async function chooseLogo() {
    const file = await pickFile("image/png,image/jpeg");
    if (!file) return;
    if (file.size > 2 * 1024 * 1024) return setLogoError(t("Pick an image under 2 MB."));
    const image = await shrinkLogo(file);
    const res = await fetch("/api/logo", { method: "POST", headers: { "Content-Type": image.type }, body: image });
    const body = (await res.json()) as { ok: boolean; error?: string };
    if (!body.ok) return setLogoError(t(body.error ?? "Upload failed."));
    setLogoError(null);
    setLogoVersion(Date.now());
    router.refresh();
  }

  async function removeLogo() {
    await fetch("/api/logo", { method: "DELETE" });
    setLogoVersion(Date.now());
    router.refresh();
  }

  return (
    <Section id="exports" title="Exports and print">
      <Row label="Name on exports">
        <TextField value={b.name} onCommit={(v) => setBrand({ name: v })} width={220} placeholder={t("e.g. Iron Coaching")} />
      </Row>
      <Row label="Logo" hint={logoError ?? t("PNG or JPEG, up to 2 MB.")} warn={logoError !== null}>
        <div className="flex items-center gap-2">
          {b.logo && (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={`/api/logo?v=${logoVersion}`} alt="" className="h-10 max-w-[140px] rounded border border-border bg-white object-contain" />
          )}
          <button type="button" onClick={chooseLogo} className="rounded border border-border px-2.5 py-1 text-[12px] text-muted hover:border-accent hover:text-accent">
            {b.logo ? t("Change…") : t("Choose…")}
          </button>
          {b.logo && (
            <button type="button" onClick={removeLogo} className="text-[12px] text-muted-2 hover:text-accent">
              {t("Remove")}
            </button>
          )}
        </div>
      </Row>
      <Row label="Header line">
        <TextField value={b.header} onCommit={(v) => setBrand({ header: v })} width={300} />
      </Row>
      <Row label="Footer line">
        <TextField value={b.footer} onCommit={(v) => setBrand({ footer: v })} width={300} />
      </Row>
      <Row label="Columns in exports" stacked>
        <div className="flex flex-wrap gap-3">
          {(
            [
              ["notes", "Coach notes"],
              ["tempo", "Tempo"],
              ["rest", "Rest time"],
              ["video", "Video link"],
            ] as const
          ).map(([key, name]) => (
            <label key={key} className="flex items-center gap-2 text-[12px]">
              <Switch on={cols[key]} onChange={(v) => update({ exportColumns: { ...cols, [key]: v } })} />
              {t(name)}
            </label>
          ))}
        </div>
      </Row>
      <Row label="Paper">
        <div className="flex gap-1.5">
          <Select
            value={settings.paper}
            options={[
              ["A4", "A4"],
              ["LETTER", "Letter"],
            ]}
            onChange={(v) => update({ paper: v as CoachSettings["paper"] })}
          />
          <Select
            value={settings.orientation}
            options={[
              ["portrait", t("Portrait")],
              ["landscape", t("Landscape")],
            ]}
            onChange={(v) => update({ orientation: v as CoachSettings["orientation"] })}
          />
        </div>
      </Row>
      <Row label="Logging boxes per set" hint="On the print sheet: 1 for the weight, 2 for weight and reps, 3 adds RPE. 0 leaves the column blank.">
        <Select value={String(settings.logBoxes)} options={["0", "1", "2", "3", "4"].map((v) => [v, v])} onChange={(v) => update({ logBoxes: Number(v) })} />
      </Row>
      <Row label="Default export">
        <Select
          value={settings.defaultExport}
          options={[
            ["xlsx", t("Whole program .xlsx")],
            ["pdf", t("Phone .pdf")],
            ["print", t("Print this phase")],
            ["csv", ".csv"],
            ["repwise", "Repwise .xlsx"],
            ["repwise-tsv", "Repwise .tsv"],
          ]}
          onChange={(v) => update({ defaultExport: v as CoachSettings["defaultExport"] })}
        />
      </Row>
      <Row label="File names" hint="{athlete}, {program}, {phase} and {date} are filled in.">
        <TextField value={settings.fileName} onCommit={(v) => update({ fileName: v || DEFAULTS.fileName })} width={300} />
      </Row>
    </Section>
  );
}

function Tracking({ settings, update }: Props) {
  const LIFTS: [MeetLift, string][] = [
    ["SQUAT", "Squat"],
    ["BENCH", "Bench"],
    ["DEADLIFT", "Deadlift"],
  ];
  return (
    <Section id="tracking" title="Tracking and competition">
      <Row label="Lifts in the total">
        <div className="flex gap-3">
          {LIFTS.map(([lift, name]) => {
            const on = settings.totalLifts.includes(lift);
            return (
              <label key={lift} className="flex items-center gap-2 text-[12px]">
                <Switch
                  on={on}
                  onChange={(v) =>
                    update({
                      totalLifts: v
                        ? LIFTS.map(([l]) => l).filter((l) => l === lift || settings.totalLifts.includes(l))
                        : settings.totalLifts.filter((l) => l !== lift),
                    })
                  }
                />
                {t(name)}
              </label>
            );
          })}
        </div>
      </Row>
      <Row label="Attempt plan, % of 1RM" hint="Suggested opener, second and third.">
        <div className="flex gap-1.5">
          {([1, 2, 3] as const).map((n) => (
            <NumberField
              key={n}
              value={Math.round(settings.attemptShare[n] * 1000) / 10}
              step={0.5}
              width={64}
              suffix="%"
              onCommit={(v) => update({ attemptShare: { ...settings.attemptShare, [n]: (v ?? DEFAULTS.attemptShare[n] * 100) / 100 } })}
            />
          ))}
        </div>
      </Row>
      <Row label="Score meets by">
        <Select
          value={settings.meetScore}
          options={[
            ["dots", "DOTS"],
            ["gl", "IPF GL"],
          ]}
          onChange={(v) => update({ meetScore: v as CoachSettings["meetScore"] })}
        />
      </Row>
      <Row label="A PR is">
        <Select
          value={settings.pr.basis}
          options={[
            ["e1rm", t("An estimated 1RM above the one on file")],
            ["weight", t("A weight lifted above the 1RM on file")],
          ]}
          onChange={(v) => update({ pr: { ...settings.pr, basis: v as CoachSettings["pr"]["basis"] } })}
        />
      </Row>
      <Row label="Highlight PRs">
        <Switch on={settings.pr.highlight} onChange={(v) => update({ pr: { ...settings.pr, highlight: v } })} />
      </Row>
      <Row label="Flag “needs a new program”" hint="On the Overview, this many weeks before a program ends.">
        <NumberField value={settings.needsProgramWeeks} min={0} max={12} width={60} suffix={t("weeks")} onCommit={(v) => update({ needsProgramWeeks: v ?? 2 })} />
      </Row>
      <ChartTabs settings={settings} update={update} />
    </Section>
  );
}

/** Tracking's own chart tabs: named, ordered and removed here; their charts are built in Tracking. */
function ChartTabs({ settings, update }: Props) {
  const tabs = settings.charts.tabs;
  const own = Object.values(settings.charts.athletes).filter(Boolean).length;
  const save = (next: typeof tabs) => update({ charts: { tabs: next } });
  const move = (i: number, j: number) => {
    if (j < 0 || j >= tabs.length) return;
    const next = [...tabs];
    [next[i], next[j]] = [next[j], next[i]];
    save(next);
  };
  return (
    <>
      <Row label="Chart tabs" stacked>
        {tabs.length === 0 ? (
          <div className="text-[12px] text-muted-2">{t("None yet.")}</div>
        ) : (
          <div className="space-y-1.5">
            {tabs.map((tab, i) => (
              <div key={tab.id} className="flex items-center gap-2 text-[12px]">
                <input
                  defaultValue={tab.name}
                  aria-label={t("Tab name")}
                  onBlur={(e) => {
                    const name = e.target.value.trim();
                    if (name && name !== tab.name) save(tabs.map((x) => (x.id === tab.id ? { ...x, name } : x)));
                  }}
                  className="w-48 rounded-[4px] border border-border bg-surface-2 px-2 py-1 outline-none focus:border-accent"
                />
                <span className="text-muted-2">{plural(tab.charts.length, "{n} chart", "{n} charts")}</span>
                <button type="button" onClick={() => move(i, i - 1)} aria-label={t("Move up")} className="ml-auto px-1 text-muted-2 hover:text-foreground">↑</button>
                <button type="button" onClick={() => move(i, i + 1)} aria-label={t("Move down")} className="px-1 text-muted-2 hover:text-foreground">↓</button>
                <button
                  type="button"
                  onClick={() => window.confirm(t("Remove the tab “{name}” and its charts?", { name: tab.name })) && save(tabs.filter((x) => x.id !== tab.id))}
                  className="px-1 text-muted-2 hover:text-accent"
                >
                  {t("Remove")}
                </button>
              </div>
            ))}
          </div>
        )}
      </Row>
      {own > 0 && (
        <Row label="Athletes with their own chart tabs" hint="Put them back on yours, and their own tabs are gone.">
          <button
            type="button"
            onClick={() => update({ charts: { athletes: Object.fromEntries(Object.keys(settings.charts.athletes).map((id) => [id, null])) } })}
            className="rounded-full border border-border px-3 py-1 text-[12px] text-muted hover:border-accent hover:text-accent"
          >
            {t("Put all {n} back", { n: own })}
          </button>
        </Row>
      )}
    </>
  );
}

function Data({ settings, update }: Props) {
  const b = settings.backup;
  const setBackup = (patch: Partial<CoachSettings["backup"]>) => update({ backup: { ...b, ...patch } });
  const [folderNote, setFolderNote] = useState<{ ok: boolean; message: string } | null>(null);
  const [restore, setRestore] = useState<RestoreStatus | null>(null);

  return (
    <Section id="data" title="Backup and data">
      <Row label="Automatic backups">
        <Switch on={b.enabled} onChange={(v) => setBackup({ enabled: v })} />
      </Row>
      <Row label="Every">
        <NumberField value={b.everyDays} min={1} max={60} width={60} suffix={t("days")} onCommit={(v) => setBackup({ everyDays: v ?? 1 })} />
      </Row>
      <Row label="Keep the last">
        <NumberField value={b.keep} min={1} max={365} width={60} suffix={t("backups")} onCommit={(v) => setBackup({ keep: v ?? 14 })} />
      </Row>
      <Row label="Backup folder" hint={folderNote ? t(folderNote.message) : t("Empty: the topset-backups folder beside the app.")} warn={folderNote?.ok === false}>
        <TextField
          value={b.folder ?? ""}
          placeholder={"D:\\Backups\\Topset"}
          width={260}
          onCommit={async (v) => {
            const check = await checkBackupFolder(v);
            setFolderNote(check);
            if (check.ok) setBackup({ folder: v.trim() || null });
          }}
        />
      </Row>
      <Row label="Back up now" hint={restore ? t(restore.text) : t("All athletes and programs as one file.")} warn={restore?.tone === "error"}>
        <div className="flex gap-1.5">
          <a href="/api/backup" download className="rounded border border-border px-2.5 py-1 text-[12px] text-muted hover:border-accent hover:text-accent">
            {t("Download")}
          </a>
          <button
            type="button"
            onClick={async () => {
              const file = await pickFile(".db");
              if (file) setRestore(await restoreBackup(file));
            }}
            className="rounded border border-border px-2.5 py-1 text-[12px] text-muted hover:border-accent hover:text-accent"
          >
            {t("Restore…")}
          </button>
        </div>
      </Row>
      <Row label="Undo reaches back">
        <NumberField value={settings.undoLimit} min={10} max={1000} width={70} suffix={t("steps")} onCommit={(v) => update({ undoLimit: v ?? 100 })} />
      </Row>
      <Row label="Reset every setting" hint="Your athletes and programs stay; only settings go back to how Topset ships.">
        <ResetAll />
      </Row>
    </Section>
  );
}

function ResetAll() {
  const [sure, setSure] = useState(false);
  const [, startTransition] = useTransition();
  if (!sure) {
    return (
      <button type="button" onClick={() => setSure(true)} className="rounded border border-border px-2.5 py-1 text-[12px] text-muted hover:border-accent hover:text-accent">
        {t("Reset…")}
      </button>
    );
  }
  return (
    <div className="flex items-center gap-2">
      <button
        type="button"
        onClick={() =>
          startTransition(async () => {
            for (const key of Object.keys(DEFAULTS)) await resetSetting(key);
            for (const key of Object.keys(PREF_DEFAULTS) as (keyof typeof PREF_DEFAULTS)[]) resetPref(key);
            location.reload();
          })
        }
        className="rounded bg-accent px-2.5 py-1 text-[12px] font-medium text-white"
      >
        {t("Reset everything")}
      </button>
      <button type="button" onClick={() => setSure(false)} className="text-[12px] text-muted-2 hover:text-foreground">
        {t("Cancel")}
      </button>
    </div>
  );
}

// ---------------------------------------------------------------------------------------
// Building blocks
