"use client";

import { t } from "@/lib/i18n";

/** DOTS or IPF GL, for every meet score on the page. */
export function ScoreToggle({ scoring, onScoring }: { scoring: "dots" | "gl"; onScoring: (kind: "dots" | "gl") => void }) {
  return (
    <div role="group" aria-label={t("Score")} className="seg">
      {(["dots", "gl"] as const).map((kind) => (
        <button
          key={kind}
          type="button"
          aria-pressed={kind === scoring}
          onClick={() => kind !== scoring && onScoring(kind)}
        >
          {kind === "gl" ? "GL" : "DOTS"}
        </button>
      ))}
    </div>
  );
}
