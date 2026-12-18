"use client";

import { useEffect, useState } from "react";
import {
  addPhase,
  archiveProgram,
  closePhaseGap,
  deleteBlock,
  deleteProgram,
  loggedSessions,
  pastePhase,
  restoreBlock,
  restoreProgram,
  setPhaseStarts,
  unpastePhase,
} from "@/app/programming/actions";
import { updateAthleteProfile } from "@/app/athletes/actions";
import { Confirm } from "@/components/Confirm";
import { programOverlaps, today } from "@/lib/dates";
import type { History } from "@/components/history";
import { t } from "@/lib/i18n";
import type { ProgramSummary } from "@/lib/queries";
import type { AthleteData } from "@/lib/types";

/*
 * Phase edits as undoable steps — the topbar, the settings and the palette all make them.
 * `open` shows a phase; each step lands back on the phase it is about.
 */

/** Adds a phase at the end of the program and opens it; undo goes back to `back`. */
export async function addPhaseUndoable(history: History, programId: string, open: (id: string) => void, back: string) {
  let id = await addPhase(programId);
  open(id);
  history.push({
    label: "add phase",
    undo: async () => {
      await deleteBlock(id);
      open(back);
    },
    redo: async () => {
      id = await addPhase(programId);
      open(id);
    },
  });
}

/** Deletes a phase, all of it kept for the undo; `after` moves off it once it is gone. */
export async function deletePhaseUndoable(
  history: History,
  phaseId: string,
  open: (id: string) => void,
  after: () => void,
) {
  let snapshot = await deleteBlock(phaseId);
  after();
  if (!snapshot) return;
  history.push({
    label: "delete phase",
    undo: async () => {
      if (snapshot) await restoreBlock(snapshot);
      open(phaseId);
    },
    redo: async () => {
      snapshot = await deleteBlock(phaseId);
      after();
    },
  });
}

/** Archives a program (`on`) or brings it back, as one undoable step; `after` redraws. */
export async function archiveProgramUndoable(history: History, programId: string, on: boolean, after: () => void) {
  await archiveProgram(programId, on);
  after();
  history.push({
    label: on ? "archive program" : "unarchive program",
    undo: async () => {
      await archiveProgram(programId, !on);
      after();
    },
    redo: async () => {
      await archiveProgram(programId, on);
      after();
    },
  });
}

/** Deletes a program, all of it kept for the undo; `after` moves off it, `back` opens it again. */
export async function deleteProgramUndoable(history: History, programId: string, after: () => void, back: () => void) {
  let snapshot = await deleteProgram(programId);
  after();
  if (!snapshot) return;
  history.push({
    label: "delete program",
    undo: async () => {
      if (snapshot) await restoreProgram(snapshot);
      back();
    },
    redo: async () => {
      snapshot = await deleteProgram(programId);
      after();
    },
  });
}

/** "Delete the program", asking about its phases and the logged sessions that go with it. */
export function DeleteProgramConfirm({
  program,
  onConfirm,
  initiallyConfirming,
}: {
  program: Pick<ProgramSummary, "id" | "name" | "phases">;
  onConfirm: () => Promise<void>;
  initiallyConfirming?: boolean;
}) {
  return (
    <Confirm
      label="Delete the program"
      question={useDeleteProgramQuestion(program)}
      initiallyConfirming={initiallyConfirming}
      onConfirm={onConfirm}
    />
  );
}

function useDeleteProgramQuestion(program: Pick<ProgramSummary, "id" | "name" | "phases">) {
  const [logged, setLogged] = useState<{ id: string; n: number } | null>(null);
  useEffect(() => {
    let live = true;
    loggedSessions(program.id).then((n) => live && setLogged({ id: program.id, n }), () => {});
    return () => {
      live = false;
    };
  }, [program.id]);
  const n = logged?.id === program.id ? logged.n : 0;
  const phases = t(program.phases.length === 1 ? "Delete “{name}” and its phase?" : "Delete “{name}” and all {n} phases?", {
    name: program.name,
    n: program.phases.length,
  });
  return n === 0 ? phases : `${phases} ${t(n === 1 ? "1 logged session goes with it." : "{n} logged sessions go with it.", { n })}`;
}

/** Closes the break or overlap before a phase; undo puts every moved phase back. */
export async function closeGapUndoable(history: History, phaseId: string) {
  let before = await closePhaseGap(phaseId);
  if (before.length === 0) return;
  history.push({
    label: "close gap",
    undo: () => setPhaseStarts(before),
    redo: async () => {
      before = await closePhaseGap(phaseId);
    },
  });
}

/** Pastes a copy of `sourceId` after `afterId` (the end when undefined) and opens it. */
/** Makes `programId` the one trained where the athlete's programs overlap; undo puts the old pick back. */
export async function setActiveProgramUndoable(history: History, athlete: AthleteData, programId: string) {
  const was = athlete.activeProgramId ?? null;
  const run = () => updateAthleteProfile(athlete.id, { activeProgramId: programId });
  await run();
  history.push({ label: "active program", undo: () => updateAthleteProfile(athlete.id, { activeProgramId: was }), redo: run });
}

/** The athlete's programs that overlap from today on, pair by pair, and which one is picked to train, if any. */
export function programOverlap(programs: ProgramSummary[], athlete: AthleteData) {
  const pairs = programOverlaps(
    programs.map((p) => ({ id: p.id, phases: p.phases.map((x) => ({ startDate: x.startDate, weeks: x.weeks.length })) })),
    today(),
  );
  const overlapping = new Set(pairs.flatMap((o) => [o.earlier, o.later]));
  const chosen = athlete.activeProgramId && overlapping.has(athlete.activeProgramId) ? athlete.activeProgramId : null;
  return { pairs, overlapping, chosen };
}

/** Moves every phase of a program by `days`, keeping their spacing; undo puts them back. */
export async function moveProgramUndoable(history: History, program: ProgramSummary, days: number) {
  const before = program.phases.map((p) => ({ id: p.id, startDate: new Date(p.startDate) }));
  const after = before.map((p) => ({ id: p.id, startDate: new Date(p.startDate.getTime() + days * 24 * 60 * 60 * 1000) }));
  await setPhaseStarts(after);
  history.push({ label: "move program", undo: () => setPhaseStarts(before), redo: () => setPhaseStarts(after) });
}

export async function pastePhaseUndoable(
  history: History,
  programId: string,
  open: (id: string) => void,
  sourceId: string,
  afterId: string | undefined,
  back: string,
  label: string,
) {
  let id = await pastePhase(sourceId, programId, afterId);
  open(id);
  history.push({
    label,
    undo: async () => {
      await unpastePhase(id);
      open(back);
    },
    redo: async () => {
      id = await pastePhase(sourceId, programId, afterId);
      open(id);
    },
  });
}

