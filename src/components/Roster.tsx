"use client";

import { SHELL_MAX_WIDTH } from "@/lib/layout";
import { Select } from "@/components/Select";
import { ProgramStatusBadge } from "@/components/ProgramStatusBadge";
import type { ProgramStatus } from "@/lib/dates";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useMemo, useState, useTransition, type ReactNode } from "react";
import { createAthlete, deleteAthlete, updateAthleteProfile } from "@/app/athletes/actions";
import { manageShare } from "@/app/settings/cloud-actions";
import { EnterShareCode } from "@/components/AthleteShares";
import { ROLE_LABEL } from "@/lib/roles";
import { canEdit, type AthleteShareInfo } from "@/lib/share";
import { formKeys, NumberInput, TextInput } from "@/components/cells";
import { parseRpeTable, parseVariationPcts, round1 } from "@/lib/intensity";
import { RpeChartEditor } from "@/components/RpeChartEditor";
import type { CheckinStatus } from "@/lib/overview";
import { library } from "@/lib/exercises";
import { ExerciseInput } from "@/components/ExerciseInput";
import { useSettings } from "@/components/SettingsProvider";
import { fresh, useCommands, type Command } from "@/lib/commands";
import type { AthleteData } from "@/lib/types";
import { plural, t } from "@/lib/i18n";
import { tutorialDid } from "@/components/Tutorial";
import type { CheckinQuestionData } from "@/lib/checkins";
import type { HubData } from "@/app/athletes/hub";
import { AthleteApp } from "@/components/athlete-hub/AthleteApp";
import { HubOverview } from "@/components/athlete-hub/HubOverview";
import { Panel } from "@/components/athlete-hub/Panel";
import { athleteHref, type AthleteTab } from "@/lib/athlete-tabs";
import { meetScore, scoreName, type Rack } from "@/lib/competition";
import { setRack } from "@/app/competition/actions";

export type RosterEntry = AthleteData & {
  /** Whether a check-in link is out. The link itself is only fetched when asked for. */
  hasLink: boolean;
  /** The athlete's consent to their health data, given in the athlete app (GDPR Art. 9). */
  consent: { since: string; guardian: boolean } | null;
  /** Whether a read-only Tracking link for a second coach is out. */
  /** How recently they checked in, by the Overview's rule. */
  checkin: CheckinStatus;
  /** Whose athlete this is, and what this coach may do with them. */
  share: AthleteShareInfo;
  /** The coaches the athlete is shared with, for their owner. */
  sharedWith: { coachId: string; name: string; role: string }[];
  /** What the athlete app asks in the check-in, in order. */
  questions: CheckinQuestionData[];
  /** The coach's own notes, never shown to the athlete. */
  notes: string | null;
  /** Rack heights per brand of rack, set from their meets. */
  racks: Record<string, Rack>;
  nextMeet: { name: string; date: string; days: number; weightClass: string | null } | null;
  /** Injuries still open today, worst first. */
  injuries: { label: string; severity: number; since: string }[];
  /** The 7-day average, else the last weigh-in of the last three weeks. */
  bodyweight: { weight: number; avg: boolean } | null;
  /** Oldest first. */
  programs: {
    id: string;
    name: string;
    firstPhaseId: string | null;
    phases: number;
    weeks: number;
    /** "1 Sep – 12 Oct"; null with no phases. */
    dates: string | null;
    status: ProgramStatus | null;
    /** Runs on some of the same days as another of the athlete's programs, from today on. */
    overlapping: boolean;
    /** Where it overlaps another program: whether it is the one trained then. */
    trained: boolean | null;
  }[];
};

const MAXES = [
  { key: "squat1RM", label: "Squat" },
  { key: "bench1RM", label: "Bench" },
  { key: "dead1RM", label: "Deadlift" },
] as const;

const TABS: { id: AthleteTab; label: string }[] = [
  { id: "overview", label: "Overview" },
  { id: "profile", label: "Profile" },
  { id: "app", label: "Athlete app" },
];


export function Roster({
  athletes,
  signedIn = false,
  picked,
  tab = "overview",
  hub = null,
  today,
  openNew = false,
  openLink,
  openPhone,
  openShare = false,
  openCode = false,
  nonce,
}: {
  athletes: RosterEntry[];
  /** Signed in to a Topset server: sharing athletes with other coaches happens there. */
  signedIn?: boolean;
  /** The athlete shown, picked in the sidebar; the first one when none is. */
  picked?: string;
  tab?: AthleteTab;
  /** The Overview tab's numbers, worked out on the server for the athlete shown. */
  hub?: HubData | null;
  today: string;
  openNew?: boolean;
  /** An athlete whose check-in link opens straight away — the palette's "Athlete check-in link…". */
  openLink?: string;
  /** An athlete whose phone link opens straight away — the palette's "Open on your phone…". */
  openPhone?: string;
  /** The picked athlete's share panel opens straight away — the palette's "Share athlete…". */
  openShare?: boolean;
  /** The share-code box opens straight away — the palette's "Enter share code…". */
  openCode?: boolean;
  /** Changes with every palette request, so asking again reopens what was closed. */
  nonce?: string;
}) {
  const router = useRouter();
  const selected = athletes.find((a) => a.id === picked) ?? athletes[0];

  /** Shows the athlete's profile, then puts the caret in one of their boxes once it's drawn. */
  const focusIn = useCallback((id: string, selector: string) => {
    router.push(athleteHref(id, "profile"));
    // Drawn once the server answers; a few tries cover a slow one.
    let tries = 0;
    const attempt = () => {
      const input = document.querySelector<HTMLInputElement>(`[data-athlete="${id}"] ${selector}`);
      if (input) {
        input.focus();
        input.select?.();
        input.scrollIntoView({ block: "center", behavior: "smooth" });
      } else if (tries++ < 20) setTimeout(attempt, 100);
    };
    attempt();
  }, [router]);

  const commands = useMemo<Command[]>(
    () =>
      athletes.flatMap((a): Command[] => {
        const latest = a.programs[a.programs.length - 1];
        return [
          {
            id: `roster-maxes-${a.id}`,
            group: "Athlete",
            title: t("Edit {name}'s 1RMs", { name: a.name }),
            keywords: "maxes squat bench deadlift total",
            kind: "athlete",
            run: () => focusIn(a.id, "[data-maxes] input"),
          },
          {
            id: `roster-variations-${a.id}`,
            group: "Athlete",
            title: t("Variation drop-off for {name}", { name: a.name }),
            keywords: "variation percent max paused pin tempo",
            kind: "athlete",
            run: () => focusIn(a.id, "[data-variations] input"),
          },
          {
            id: `roster-rpe-${a.id}`,
            group: "Athlete",
            title: t("RPE chart for {name}", { name: a.name }),
            keywords: "rpe chart curve percent reps own custom",
            kind: "athlete",
            run: () => focusIn(a.id, "[data-rpe] button"),
          },
          {
            id: `roster-notes-${a.id}`,
            group: "Athlete",
            title: t("Notes on {name}", { name: a.name }),
            keywords: "notes goals history memo",
            kind: "athlete",
            run: () => focusIn(a.id, "[data-notes]"),
          },
          {
            id: `roster-link-${a.id}`,
            group: "Athlete",
            title: t("Check-in link for {name}", { name: a.name }),
            keywords: "qr phone share athlete app",
            kind: "athlete",
            run: () => router.push(fresh(`/athletes?link=${a.id}`)),
          },
          {
            id: `roster-phone-${a.id}`,
            group: "Athlete",
            title: t("Open {name} on your phone", { name: a.name }),
            keywords: "qr phone mobile coach review chat",
            kind: "athlete",
            run: () => router.push(fresh(`/athletes?phone=${a.id}`)),
          },
          {
            id: `roster-data-${a.id}`,
            group: "Export",
            title: t("Export all data for {name} (.json)", { name: a.name }),
            keywords: "gdpr dsgvo privacy access request download personal data",
            run: () => {
              const link = document.createElement("a");
              link.href = `/api/athlete-data?athleteId=${a.id}`;
              link.click();
            },
          },
          ...(latest?.firstPhaseId
            ? [
                {
                  id: `roster-export-${a.id}`,
                  group: "Export",
                  title: t("Export {program} for {name} (.xlsx)", { program: latest.name, name: a.name }),
                  keywords: "excel latest",
                  run: () => {
                    // A download, not a page: a link click keeps the roster on screen.
                    const link = document.createElement("a");
                    link.href = `/api/export?blockId=${latest.firstPhaseId}&format=xlsx`;
                    link.click();
                  },
                },
              ]
            : []),
        ];
      }),
    [athletes, router, focusIn],
  );
  useCommands("roster", commands);

  if (!selected) {
    return (
      <div style={{ maxWidth: SHELL_MAX_WIDTH }} className="mx-auto w-full px-7 py-[22px]">
        <div className="flex items-end justify-between gap-4">
          <h1 className="text-[22px] font-semibold tracking-tight">{t("Athletes")}</h1>
          <div className="flex items-center gap-2">
            {signedIn && <EnterShareCode key={`code-${nonce ?? ""}`} initiallyOpen={openCode} />}
            <NewAthleteButton key={`new-${nonce ?? ""}`} initiallyOpen={openNew} />
          </div>
        </div>
        <div className="mt-6 border-t border-line px-6 py-12 text-center text-[13px] text-muted">
          {t("No athletes yet. Add your first one to start programming.")}
        </div>
      </div>
    );
  }

  // Asked for again from the palette: the nonce remounts the tab, so a closed panel reopens.
  const linkOpen = selected.id === openLink;
  const phoneOpen = selected.id === openPhone;
  const again = linkOpen || phoneOpen || openShare ? `${selected.id}-${nonce ?? ""}` : selected.id;

  return (
    <div style={{ maxWidth: SHELL_MAX_WIDTH }} className="mx-auto w-full px-7 py-[22px]">
      <AthleteHeader key={selected.id} athlete={selected} signedIn={signedIn}>
        {signedIn && <EnterShareCode key={`code-${nonce ?? ""}`} initiallyOpen={openCode} />}
        {/* The sidebar has the add button; the palette's "New athlete…" opens it here. */}
        {openNew && <NewAthleteButton key={`new-${nonce ?? ""}`} initiallyOpen />}
      </AthleteHeader>
      <HubTabs athleteId={selected.id} tab={tab} />
      <div className="mt-5">
        {tab === "overview" ? (
          hub?.athleteId === selected.id && <HubOverview key={selected.id} data={hub} sex={selected.sex ?? null} readOnly={!canEdit(selected.share)} />
        ) : tab === "app" ? (
          <AthleteApp key={again} athlete={selected} signedIn={signedIn} today={today} linkOpen={linkOpen} shareOpen={openShare} phoneOpen={phoneOpen} />
        ) : (
          <AthleteCard key={selected.id} athlete={selected} />
        )}
      </div>
    </div>
  );
}

/** The hub's tabs, each a page of its own and a palette command. */
function HubTabs({ athleteId, tab }: { athleteId: string; tab: AthleteTab }) {
  const router = useRouter();
  const commands = useMemo<Command[]>(
    () =>
      TABS.map((v) => ({
        id: `athlete-tab-${v.id}`,
        group: "Athlete",
        title: t(v.label),
        keywords: "athlete tab overview profile app check-in questions link",
        kind: "place" as const,
        run: () => router.push(athleteHref(athleteId, v.id)),
      })),
    [athleteId, router],
  );
  useCommands("athlete-tabs", commands);

  return (
    <nav role="tablist" aria-label={t("Athlete")} className="mt-4 flex gap-[22px] border-b border-line">
      {TABS.map((v) => {
        const on = v.id === tab;
        return (
          <Link
            key={v.id}
            role="tab"
            aria-selected={on}
            href={athleteHref(athleteId, v.id)}
            scroll={false}
            className={`-mb-px border-b-2 py-2 text-[13px] ${
              on ? "border-accent font-medium text-foreground" : "border-transparent text-muted hover:text-foreground"
            }`}
          >
            {t(v.label)}
          </Link>
        );
      })}
    </nav>
  );
}

/** Who the athlete is, on every tab: their name to rename, how they're doing at a glance, and where to go next. */
function AthleteHeader({ athlete, signedIn, children }: { athlete: RosterEntry; signedIn: boolean; children?: ReactNode }) {
  const [, startTransition] = useTransition();
  const [leaving, startLeaving] = useTransition();
  const readOnly = !canEdit(athlete.share);
  const training = athlete.programs.find((p) => p.status === "active");
  const unit = athlete.unit === "LB" ? "lb" : "kg";
  const total = MAXES.every((m) => athlete[m.key] !== null) ? MAXES.reduce((sum, m) => sum + (athlete[m.key] ?? 0), 0) : null;
  // One plain line on how they're doing: who they lift as, the total, the last check-in, the scale.
  const facts = [
    [athlete.sex ? (athlete.sex === "M" ? t("Men") : t("Women")) : null, athlete.nextMeet?.weightClass ?? null, total !== null ? `${round1(total)} ${unit} ${t("total")}` : null]
      .filter(Boolean)
      .join(", "),
    athlete.checkin.label,
    athlete.bodyweight ? null : t("no weigh-in for three weeks"),
    training ? training.name : null,
  ].filter((f): f is string => !!f);

  return (
    <header data-athlete={athlete.id} className="flex flex-wrap items-start gap-3">
      <div className="min-w-0 flex-1 basis-[260px]">
        <h1 className="sr-only">{athlete.name}</h1>
        <fieldset
          disabled={readOnly}
          className="-ml-2 max-w-[420px] rounded-[4px] border border-transparent hover:border-border focus-within:border-accent"
          title={readOnly ? undefined : t("Click to rename")}
        >
          <TextInput
            value={athlete.name}
            placeholder={t("Athlete name")}
            onCommit={(v) => v && startTransition(() => void updateAthleteProfile(athlete.id, { name: v }))}
            className="!text-[20px] font-semibold"
          />
        </fieldset>
        <p className="mt-0.5 text-[13px] text-muted-2">
          <span>{facts.map((f) => `${f.slice(0, 1).toUpperCase()}${f.slice(1)}`).join(". ")}.</span>
          {athlete.share.role !== "own" ? (
            <>
              {" "}
              {t("Shared by {name}", { name: athlete.share.owner })}, {t(ROLE_LABEL[athlete.share.role]).toLowerCase()}.
              {signedIn && (
                <button
                  type="button"
                  disabled={leaving}
                  onClick={() => {
                    if (!window.confirm(t("Take {name} off your roster? {owner} can share them with you again.", { name: athlete.name, owner: athlete.share.owner }))) return;
                    startLeaving(async () => {
                      const out = await manageShare({ action: "remove", athleteId: athlete.id, coachId: athlete.share.me });
                      if (out.error) window.alert(out.error);
                    });
                  }}
                  className="ml-1.5 underline-offset-2 hover:text-miss hover:underline"
                >
                  {t("Leave")}
                </button>
              )}
            </>
          ) : (
            athlete.sharedWith.length > 0 && ` ${t("Shared with {names}", { names: athlete.sharedWith.map((s) => s.name).join(", ") })}.`
          )}
        </p>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        {children}
        <Link
          href={`/tracking?athlete=${athlete.id}`}
          className="btn text-muted"
        >
          {t("Tracking")}
        </Link>
        <Link href={`/programming?athlete=${athlete.id}`} className="btn-pri">
          {t("Open programming")}
        </Link>
      </div>
    </header>
  );
}

/** Saved on the way out, so typing never waits on the server. */
function NotesField({ value, onCommit }: { value: string | null; onCommit: (v: string | null) => void }) {
  const [draft, setDraft] = useState(value ?? "");
  return (
    <textarea
      data-notes
      value={draft}
      rows={4}
      aria-label={t("Notes")}
      placeholder={t("Goals, history, anything to remember. Only you see this.")}
      onChange={(e) => setDraft(e.target.value)}
      onBlur={() => draft !== (value ?? "") && onCommit(draft)}
      className="w-full resize-y rounded-[4px] border border-border bg-background px-2 py-1.5 text-[13px] leading-relaxed outline-none placeholder:text-muted-2 hover:border-muted-2 focus:border-accent"
    />
  );
}

/** The Profile tab: the numbers at a glance, then everything the plan is worked out from, panel by panel. */
function AthleteCard({ athlete }: { athlete: RosterEntry }) {
  const [, startTransition] = useTransition();
  const own = athlete.share.role === "own";
  // Shared to view or review: everything shows, nothing changes.
  const readOnly = !canEdit(athlete.share);
  const unit = athlete.unit === "LB" ? "lb" : "kg";
  const complete = MAXES.every((m) => athlete[m.key] !== null);
  const total = MAXES.reduce((sum, m) => sum + (athlete[m.key] ?? 0), 0);
  const weight = athlete.bodyweight?.weight ?? null;
  const score = complete ? meetScore(total, weight, athlete.sex, athlete.unit) : null;

  function patch(data: Parameters<typeof updateAthleteProfile>[1]) {
    startTransition(() => {
      void updateAthleteProfile(athlete.id, data);
    });
  }

  return (
    <div data-athlete={athlete.id} className="flex flex-col gap-4">
      {readOnly && (
        <p className="text-[12px] text-muted">
          {athlete.share.role === "review"
            ? t("{owner} shared {name} with you to review: you can mark sessions reviewed and write to them, not change the plan.", { owner: athlete.share.owner, name: athlete.name })
            : t("{owner} shared {name} with you to view: you see everything but can't change anything.", { owner: athlete.share.owner, name: athlete.name })}
        </p>
      )}

      <fieldset disabled={readOnly} className="contents">
        <div className="grid items-start gap-x-12 gap-y-7 lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
          <div className="flex min-w-0 flex-col gap-7">
            <Panel
              title={t("Maxes")}
              aside={<UnitToggle unit={athlete.unit} onChange={(u) => patch({ unit: u })} />}
            >
              <table data-maxes className="sheet">
                <thead>
                  <tr>
                    <th>{t("Lift")}</th>
                    <th className="num">1RM</th>
                    <th />
                  </tr>
                </thead>
                <tbody>
                  {MAXES.map((m) => (
                    <tr key={m.key}>
                      <td>{t(m.label)}</td>
                      <td className="num w-[120px]">
                        <NumberInput value={athlete[m.key]} align="right" onCommit={(v) => patch({ [m.key]: v })} className="!px-0 font-semibold" />
                      </td>
                      <td className="w-[40px] text-muted-2">{unit}</td>
                    </tr>
                  ))}
                  <tr>
                    <td className="text-muted">{t("Total")}</td>
                    <td className="num font-semibold">{total > 0 ? round1(total) : ""}</td>
                    <td className="text-muted-2">{total > 0 ? unit : ""}</td>
                  </tr>
                  {(score !== null || weight !== null) && (
                    <tr>
                      <td className="text-muted">{score !== null ? scoreName() : t("Bodyweight")}</td>
                      <td className="num">{score !== null ? round1(score) : weight}</td>
                      <td className="text-muted-2">{score !== null ? "" : unit}</td>
                    </tr>
                  )}
                </tbody>
              </table>
            </Panel>

            <Panel title={t("Variation drop-off")}>
              <VariationDropoffs athlete={athlete} patch={patch} />
            </Panel>

            <Panel title={t("RPE chart")}>
              <AthleteRpeChart athlete={athlete} patch={patch} />
            </Panel>
          </div>

          <div className="flex min-w-0 flex-col gap-7">
            <Panel title={t("Competition")}>
              <div className="grid grid-cols-[96px_minmax(0,1fr)] items-center gap-x-3 gap-y-2.5 border-t border-border pt-2.5 text-[13px]">
                <span className="text-muted" title={t("Division, for DOTS and GL")}>
                  {t("Division")}
                </span>
                <DivisionToggle sex={athlete.sex ?? null} onChange={(sex) => patch({ sex })} />
                <span className="text-muted">{t("Next meet")}</span>
                {athlete.nextMeet ? (
                  <Link href={`/competition?athlete=${athlete.id}`} className="group min-w-0">
                    <span className="font-medium group-hover:text-accent">{athlete.nextMeet.name}</span>
                    <span className="text-muted-2">
                      {", "}
                      {athlete.nextMeet.date}, {t("in {n} days", { n: athlete.nextMeet.days })}
                      {athlete.nextMeet.weightClass ? `, ${athlete.nextMeet.weightClass}` : ""}
                    </span>
                  </Link>
                ) : (
                  <Link href={`/competition?athlete=${athlete.id}`} className="text-muted-2 hover:text-accent">
                    {t("Add one")}
                  </Link>
                )}
              </div>
              <RackHeights athleteId={athlete.id} racks={athlete.racks} />
            </Panel>

            <Panel
              title={t("Injuries")}
              aside={
                <Link href={`/tracking?athlete=${athlete.id}&view=wellness`} className="text-[12px] text-muted hover:text-foreground">
                  {t("Wellness")}
                </Link>
              }
            >
              {athlete.injuries.length === 0 ? (
                <span className="border-t border-border pt-2 text-[12px] text-muted-2">{t("None open")}</span>
              ) : (
                <table className="sheet">
                  <thead>
                    <tr>
                      <th>{t("Where")}</th>
                      <th className="num">{t("Pain")}</th>
                      <th className="num">{t("Since")}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {athlete.injuries.map((i, n) => (
                      <tr key={n}>
                        <td>{i.label}</td>
                        <td className={`num ${i.severity >= 4 ? "text-miss" : "text-warn"}`}>{i.severity}/5</td>
                        <td className="num text-muted">{i.since}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </Panel>

            <Panel
              title={t("Programs")}
              aside={
                !readOnly && (
                  <Link href={`/programming?athlete=${athlete.id}`} className="text-[12px] text-muted hover:text-accent">
                    {t("Programming")}
                  </Link>
                )
              }
            >
              {athlete.programs.length === 0 ? (
                <span className="border-t border-border pt-2 text-[12px] text-muted-2">{t("No program yet")}</span>
              ) : (
                <table className="sheet">
                  <thead>
                    <tr>
                      <th>{t("Program")}</th>
                      <th>{t("Dates")}</th>
                      <th className="num">{t("Weeks")}</th>
                      <th />
                    </tr>
                  </thead>
                  <tbody>
                    {[...athlete.programs].reverse().map((p) => (
                      <tr key={p.id} className={p.status === "active" ? "bg-accent/[0.06]" : ""}>
                        <td>
                          <span className="flex flex-wrap items-center gap-2">
                            <Link href={`/programming?athlete=${athlete.id}&program=${p.id}`} className="font-semibold hover:text-accent">
                              {p.name}
                            </Link>
                            {p.status && (
                              <ProgramStatusBadge
                                status={p.status}
                                trained={p.trained}
                                onSwitch={
                                  p.trained === null
                                    ? undefined
                                    : () => {
                                        // A paused one takes over; the trained one hands over to another it overlaps.
                                        const next = p.trained ? athlete.programs.find((x) => x.overlapping && x.id !== p.id)?.id : p.id;
                                        if (next) patch({ activeProgramId: next });
                                      }
                                }
                              />
                            )}
                          </span>
                        </td>
                        <td className="text-muted">{p.dates ?? ""}</td>
                        <td className="num text-muted" title={plural(p.phases, "{n} phase", "{n} phases")}>
                          {p.weeks}
                        </td>
                        <td className="num">
                          {p.firstPhaseId && (
                            <a href={`/api/export?blockId=${p.firstPhaseId}&format=xlsx`} className="text-[12px] text-muted hover:text-foreground">
                              {t("Export")}
                            </a>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </Panel>

            <Panel title={t("Notes")} hint={t("Only you see this")}>
              <NotesField value={athlete.notes} onCommit={(v) => patch({ notes: v })} />
            </Panel>
          </div>
        </div>

        <footer className="flex flex-wrap items-center gap-4 text-[12px]">
          {athlete.hasLink && (
            <span className="text-muted-2">
              <span className={`mr-1.5 inline-block size-1.5 rounded-full align-middle ${athlete.consent ? "bg-ok" : "bg-warn"}`} />
              {athlete.consent
                ? t(athlete.consent.guardian ? "Data consent since {date}, with a parent's agreement" : "Data consent since {date}", { date: athlete.consent.since })
                : t("No data consent yet: the athlete app asks on first open")}
            </span>
          )}
          {/* What the coach hands over when an athlete asks for their data. */}
          <a href={`/api/athlete-data?athleteId=${athlete.id}`} className="text-muted-2 hover:text-foreground" title={t("Everything kept about the athlete, to hand over when they ask for their data")}>
            {t("Export all data (.json)")}
          </a>
          {own && <DeleteAthleteButton athlete={athlete} />}
        </footer>
      </fieldset>
    </div>
  );
}

/**
 * How far under the competition max this athlete trains variations, as a small sheet:
 * the default first, then any exercise that sits elsewhere (a paused squat at 85, a
 * board press at 110). The blank last row adds one, with the grid's Tab completion.
 */
function VariationDropoffs({
  athlete,
  patch,
}: {
  athlete: RosterEntry;
  patch: (data: Parameters<typeof updateAthleteProfile>[1]) => void;
}) {
  const fallback = useSettings().settings.variationPercent;
  const own = parseVariationPcts(athlete.variationPcts);
  const base = athlete.variationPct ?? fallback;
  const names = library()
    .entries.filter((e) => e.tier === "VARIATION")
    .map((e) => e.name);
  // Remounts the blank row after each add, so it comes back empty.
  const [added, setAdded] = useState(0);

  const save = (next: Record<string, number>) =>
    patch({ variationPcts: Object.keys(next).length > 0 ? JSON.stringify(next) : null });

  function rename(from: string, to: string | null) {
    const name = to?.trim() ?? "";
    if (name === from) return;
    // Rebuilt in order, so a renamed row stays where it was.
    const next: Record<string, number> = {};
    for (const [k, v] of Object.entries(own)) {
      if (k === from) {
        if (name && !(name in own)) next[name] = v;
      } else next[k] = v;
    }
    save(next);
  }

  const cell = "border-b border-line px-0.5";
  const head = "h-[30px] border-b border-border px-2 text-left text-[11px] font-medium uppercase tracking-[0.08em] text-muted-2";

  return (
    <table data-variations className="w-full max-w-[360px] border-collapse text-[13px]">
      <thead>
        <tr>
          <th className={head}>{t("Exercise")}</th>
          <th className={`${head} w-[80px] text-right`}>{t("% max")}</th>
        </tr>
      </thead>
      <tbody>
        <tr>
          <td className={`${cell} px-2 font-medium`}>{t("Default")}</td>
          <td className={cell}>
            <NumberInput
              value={athlete.variationPct}
              placeholder={String(fallback)}
              align="right"
              onCommit={(v) => patch({ variationPct: v })}
              className="!text-[13px]"
            />
          </td>
        </tr>
        {Object.entries(own).map(([name, pct]) => (
          <tr key={name}>
            <td className={cell}>
              <ExerciseInput value={name} history={names} onCommit={(v) => rename(name, v)} className="!text-[13px]" />
            </td>
            <td className={cell}>
              <NumberInput
                value={pct}
                align="right"
                onCommit={(v) => {
                  const next = { ...own };
                  if (v === null || v <= 0) delete next[name];
                  else next[name] = v;
                  save(next);
                }}
                className="!text-[13px]"
              />
            </td>
          </tr>
        ))}
        <tr>
          <td className={cell}>
            <ExerciseInput
              key={added}
              value=""
              history={names.filter((n) => !(n in own))}
              placeholder={t("+ exercise")}
              onCommit={(v) => {
                const name = v?.trim();
                if (!name || name in own) return;
                save({ ...own, [name]: base });
                setAdded((n) => n + 1);
                // The fresh blank row takes the caret, so a list goes in without the mouse.
                setTimeout(() => document.querySelector<HTMLInputElement>(`[data-athlete="${athlete.id}"] [data-variations] tr:last-child input`)?.focus(), 50);
              }}
              className="!text-[13px]"
            />
          </td>
          <td className={`${cell} px-2 text-right text-muted-2`}>{base}</td>
        </tr>
      </tbody>
    </table>
  );
}

/**
 * The athlete's own RPE chart, or the coach's until one is made. Kept here as it is edited,
 * so a dragged curve stays put while the save goes through.
 */
function AthleteRpeChart({
  athlete,
  patch,
}: {
  athlete: RosterEntry;
  patch: (data: Parameters<typeof updateAthleteProfile>[1]) => void;
}) {
  const coach = useSettings().settings.rpeTable;
  const [own, setOwn] = useState(() => parseRpeTable(athlete.rpeTable));
  const [synced, setSynced] = useState(athlete.rpeTable);
  if (synced !== athlete.rpeTable) {
    setSynced(athlete.rpeTable);
    setOwn(parseRpeTable(athlete.rpeTable));
  }

  const save = (table: typeof own) => {
    setOwn(table);
    patch({ rpeTable: table ? JSON.stringify(table) : null });
  };
  const link = "btn text-muted";

  if (!own) {
    return (
      <div data-rpe className="flex flex-wrap items-center gap-3 text-[12px]">
        <span className="text-muted-2">{t("Uses your chart from Settings.")}</span>
        <button type="button" onClick={() => save(coach)} className={link}>
          {t("Give them their own")}
        </button>
      </div>
    );
  }
  return (
    <div data-rpe className="flex flex-col gap-2">
      <RpeChartEditor table={own} base={coach} onChange={save} />
      <div>
        <button type="button" onClick={() => save(null)} className={link}>
          {t("Back to your chart")}
        </button>
      </div>
    </div>
  );
}

/** Men or women, for DOTS and GL; clicking the one on clears it. */
/**
 * Their settings on each brand of rack they've competed on, set from a meet's Road tab and
 * read by every later meet on the same racks. A brand cleared of every height drops off.
 */
function RackHeights({ athleteId, racks }: { athleteId: string; racks: Record<string, Rack> }) {
  const [, startTransition] = useTransition();
  const [adding, setAdding] = useState<string | null>(null);
  const brands = Object.keys(racks);
  const save = (brand: string, patch: Partial<Rack>) =>
    startTransition(() => {
      void setRack(athleteId, brand, patch);
    });
  const row = (brand: string, rack: Rack | null) => (
    <tr key={brand}>
      <td className="font-medium">{brand}</td>
      {(["squat", "bench", "safety"] as const).map((key) => (
        <td key={key} className="w-[72px] !px-0.5">
          <TextInput value={rack?.[key] ?? null} onCommit={(v) => save(brand, { [key]: v })} />
        </td>
      ))}
    </tr>
  );

  return (
    <div className="mt-5 flex flex-col gap-1">
      <h3 className="text-[13px] font-semibold">{t("Rack heights")}</h3>
      <table className="sheet">
        <thead>
          <tr>
            <th>{t("Rack")}</th>
            <th>{t("Squat")}</th>
            <th>{t("Bench")}</th>
            <th>{t("Safeties")}</th>
          </tr>
        </thead>
        <tbody>
          {brands.map((b) => row(b, racks[b]))}
          {adding !== null && !brands.includes(adding) && adding.trim() !== "" && row(adding.trim(), null)}
          <tr>
            <td colSpan={4} className="!px-0.5">
              <TextInput value={null} placeholder={t("+ Add a rack brand")} onCommit={(v) => setAdding(v?.trim() || null)} />
            </td>
          </tr>
        </tbody>
      </table>
    </div>
  );
}

function DivisionToggle({ sex, onChange }: { sex: string | null; onChange: (sex: "M" | "F" | null) => void }) {
  return (
    <div className="seg w-fit shrink-0">
      {(["M", "F"] as const).map((s) => (
        <button
          key={s}
          type="button"
          aria-pressed={s === sex}
          onClick={() => onChange(s === sex ? null : s)}
        >
          {s === "M" ? t("Men") : t("Women")}
        </button>
      ))}
    </div>
  );
}

function UnitToggle({
  unit,
  onChange,
}: {
  unit: AthleteData["unit"];
  onChange: (u: AthleteData["unit"]) => void;
}) {
  return (
    <div className="seg shrink-0">
      {(["KG", "LB"] as const).map((u) => (
        <button
          key={u}
          type="button"
          aria-pressed={u === unit}
          onClick={() => u !== unit && onChange(u)}
        >
          {u.toLowerCase()}
        </button>
      ))}
    </div>
  );
}

function DeleteAthleteButton({ athlete }: { athlete: RosterEntry }) {
  const [confirming, setConfirming] = useState(false);
  const [pending, setPending] = useState(false);

  if (!confirming) {
    return (
      <button
        type="button"
        onClick={() => setConfirming(true)}
        className="text-[12px] text-muted-2 hover:text-miss"
      >
        {t("Remove athlete")}
      </button>
    );
  }

  return (
    <div className="flex items-center gap-2">
      <span className="text-[12px] text-muted">
        {t(athlete.programs.length === 1 ? "Delete {name} and {n} program?" : "Delete {name} and {n} programs?", { name: athlete.name, n: athlete.programs.length })}{" "}
        {t("Older daily backups on this computer keep a copy until they roll over.")}
      </span>
      <button
        type="button"
        disabled={pending}
        onClick={async () => {
          setPending(true);
          await deleteAthlete(athlete.id);
        }}
        className="rounded bg-accent px-2 py-0.5 text-[11px] font-medium text-white disabled:opacity-60"
      >
        {pending ? t("Deleting…") : t("Delete")}
      </button>
      <button
        type="button"
        onClick={() => setConfirming(false)}
        className="text-[11px] text-muted-2 hover:text-foreground"
      >
        {t("Cancel")}
      </button>
    </div>
  );
}

export function NewAthleteButton({
  compact = false,
  initiallyOpen = false,
}: {
  compact?: boolean;
  initiallyOpen?: boolean;
}) {
  const router = useRouter();
  const [open, setOpen] = useState(initiallyOpen);
  const [pending, setPending] = useState(false);
  const { defaultUnit } = useSettings().settings;
  const blank = () => ({
    name: "",
    unit: defaultUnit as AthleteData["unit"],
    squat1RM: "",
    bench1RM: "",
    dead1RM: "",
  });
  const [form, setForm] = useState(blank);

  const field =
    "w-full rounded border border-border bg-surface px-2 py-1.5 text-[12px] outline-none focus:ring-1 focus:ring-accent/60";

  function num(v: string) {
    const n = Number(v.trim());
    return v.trim() === "" || Number.isNaN(n) ? null : n;
  }

  async function submit() {
    setPending(true);
    const id = await createAthlete({
      name: form.name,
      unit: form.unit,
      squat1RM: num(form.squat1RM),
      bench1RM: num(form.bench1RM),
      dead1RM: num(form.dead1RM),
    });
    setPending(false);
    setOpen(false);
    setForm(blank());
    tutorialDid("athlete");
    router.push(`/programming?athlete=${id}`);
  }

  return (
    <div className="relative">
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        className={
          compact
            ? "w-full rounded-[4px] border border-dashed border-border px-3 py-2 text-left text-[12px] text-muted-2 hover:border-accent hover:text-accent"
            : "btn-pri"
        }
      >
        {t("+ Add athlete")}
      </button>

      {open && (
        <div
          onKeyDown={formKeys(submit, () => setOpen(false), pending)}
          className={`absolute top-full z-40 mt-2 w-[268px] rounded-[4px] border border-border bg-surface-2 p-3 text-left shadow-xl shadow-black/50 ${
            compact ? "left-0" : "right-0"
          }`}
        >
          <div className="text-[12px] text-muted-2">{t("New athlete")}</div>

          <input
            autoFocus
            value={form.name}
            placeholder={t("Full name")}
            onChange={(e) => setForm({ ...form, name: e.target.value })}
            className={`mt-2 ${field}`}
          />

          <Select<AthleteData["unit"]>
            value={form.unit}
            onChange={(unit) => setForm({ ...form, unit })}
            options={[
              { value: "KG", label: t("kg") },
              { value: "LB", label: t("lb") },
            ]}
            className={`mt-1.5 w-full ${field}`}
          />

          <div className="mt-1.5 flex gap-1.5">
            {(["squat1RM", "bench1RM", "dead1RM"] as const).map((k, i) => (
              <input
                key={k}
                inputMode="decimal"
                value={form[k]}
                placeholder={["SQ", "BP", "DL"][i]}
                onChange={(e) => setForm({ ...form, [k]: e.target.value })}
                className={field}
              />
            ))}
          </div>

          <div className="mt-2.5 flex justify-end gap-1.5">
            <button
              type="button"
              onClick={() => setOpen(false)}
              className="rounded border border-border px-2.5 py-1 text-[11px] text-muted hover:text-foreground"
            >
              {t("Cancel")}
            </button>
            <button
              type="button"
              disabled={pending}
              onClick={submit}
              className="rounded bg-accent px-2.5 py-1 text-[11px] font-medium text-white disabled:opacity-60"
            >
              {pending ? t("Adding…") : t("Add")}
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
