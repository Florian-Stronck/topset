"use client";

import { ChartCard, ComboChart, compact, Legend, PieChart, ScatterChart, type ComboSeries } from "@/components/charts/charts";
import { useSettings } from "@/components/SettingsProvider";
import { normalize } from "@/lib/chart-library";
import { formatDate } from "@/lib/dates";
import { t } from "@/lib/i18n";
import { bucket, fitLine, PALETTE, reduce, type MetricDef, type Metrics } from "@/lib/metrics";
import { addDays } from "@/lib/schedule";
import type { ChartMetric, ChartSpec } from "@/lib/settings";

/** The days a chart covers. */
function spanOf(spec: Pick<ChartSpec, "range" | "metrics">, metrics: Metrics, today: string, phase: { from: string; to: string } | null) {
  if (spec.range === "phase" && phase) return phase;
  if (spec.range === "all") {
    const first = spec.metrics.map((m) => metrics.points[m.id]?.[0]?.[0]).filter((d): d is string => !!d).sort()[0];
    return { from: first && first < today ? first : addDays(today, -27), to: today };
  }
  return { from: addDays(today, -((typeof spec.range === "number" ? spec.range : 28) - 1)), to: today };
}

/** A chart as its spec says, from the athlete's measures. */
export function ChartView({
  spec: saved,
  metrics,
  today,
  phase,
  controls,
  height,
}: {
  spec: ChartSpec;
  metrics: Metrics;
  today: string;
  phase: { from: string; to: string } | null;
  controls?: React.ReactNode;
  height?: number;
}) {
  const { settings } = useSettings();
  const spec = normalize(saved);
  const tall = height ?? (spec.tall ? 320 : 220);
  const { from, to } = spanOf(spec, metrics, today, phase);
  const defs = new Map(metrics.defs.map((d) => [d.id, d]));
  // A measure this athlete never logged is left off, rather than named by its id.
  const shown = spec.metrics
    .map((m, i) => ({ m, i, def: defs.get(m.id) }))
    .filter((x): x is { m: ChartMetric; i: number; def: MetricDef } => x.def !== undefined)
    .map(({ m, i, def }) => ({
      m,
      def,
      key: `${m.id}#${i}`,
      label: m.label?.trim() || (def.unit ? `${def.label} (${def.unit})` : def.label),
      color: m.color ?? def.color ?? PALETTE[i % PALETTE.length],
      agg: m.agg ?? def.agg,
    }));
  const empty = t("Nothing logged for this in that time.");
  const pie = spec.kind === "pie" || spec.kind === "donut";

  const series = (x: (typeof shown)[number]) => bucket(metrics.points[x.m.id] ?? [], spec.by, x.agg, from, to, settings.weekStart);
  const period = spec.by === "week" ? t("/wk") : t("/day");
  // Each measure's trend, as change per day or week, for the legend.
  const slopes = new Map<string, string>();

  let chart: React.ReactNode;
  let note: string;
  if (spec.kind === "scatter") {
    const [across, ...up] = shown;
    note = `${spec.by === "week" ? t("per week") : t("per day")} · ${formatDate(from)} – ${formatDate(to)}`;
    const xs = across ? series(across) : [];
    chart = (
      <ScatterChart
        height={tall}
        label={spec.title}
        empty={up.length === 0 ? t("Add a second measure to plot against the first.") : empty}
        xLabel={across ? `${across.label} →` : ""}
        series={up.map((s) => {
          const ys = series(s);
          const points = xs.flatMap((b, i) => (b.value !== null && ys[i].value !== null ? [{ x: b.value, y: ys[i].value as number, tag: formatDate(b.key) }] : []));
          return { key: s.key, label: s.label, color: s.color, points, trend: s.m.trend ? fitLine(points.map((p) => [p.x, p.y])) : null };
        })}
      />
    );
  } else if (pie) {
    note = `${formatDate(from)} – ${formatDate(to)}`;
    chart = (
      <PieChart
        donut={spec.kind === "donut"}
        height={tall - 20}
        label={spec.title}
        empty={empty}
        slices={shown.map((x) => {
          const values = (metrics.points[x.m.id] ?? []).filter(([d]) => d >= from && d <= to).map(([, v]) => v);
          return { key: x.key, label: x.label, color: x.color, value: values.length ? Math.round(reduce(values, x.agg) * 10) / 10 : 0 };
        })}
      />
    );
  } else {
    note = spec.by === "week" ? t("per week") : t("per day");
    const combo: ComboSeries[] = shown.map((x) => {
      const values = series(x).map((b) => b.value);
      const trend = x.m.trend ? fitLine(values.flatMap((v, i) => (v === null ? [] : [[i, v] as [number, number]]))) : null;
      if (trend) slopes.set(x.key, `${trend.slope >= 0 ? "+" : ""}${compact(trend.slope)}${period}`);
      return { key: x.key, label: x.label, color: x.color, type: x.m.type ?? "line", axis: x.m.axis ?? "left", dashed: x.m.dashed, values, trend };
    });
    const categories = bucket([], spec.by, "avg", from, to, settings.weekStart).map((b) => formatDate(b.key));
    chart = (
      <ComboChart
        categories={categories}
        series={combo}
        height={tall}
        label={spec.title}
        empty={empty}
        stack={spec.stack}
        left={spec.left}
        right={spec.right}
        refLine={spec.ref}
        labels={spec.labels}
        // About as many dates as fit under a half-width card, twice that across the page.
        xLabelEvery={Math.max(1, Math.ceil(categories.length / (spec.wide ? 12 : 6)))}
      />
    );
  }

  return (
    <ChartCard title={spec.title.toUpperCase()} note={note} controls={controls}>
      {!pie && (spec.kind === "scatter" ? shown.length > 2 : shown.length > 1 || slopes.size > 0) && (
        <div className="mb-1">
          <Legend
            series={(spec.kind === "scatter" ? shown.slice(1) : shown).map((x) => ({
              key: x.key,
              label: [x.label, x.m.axis === "right" && spec.kind !== "scatter" ? "→" : "", slopes.has(x.key) ? `· ${t("trend")} ${slopes.get(x.key)}` : ""].filter(Boolean).join(" "),
              color: x.color,
            }))}
          />
        </div>
      )}
      {chart}
    </ChartCard>
  );
}
