import assert from "node:assert/strict";
import { test } from "node:test";
import { fitIntensity, parseIntensity } from "@/lib/intensity";

test("reads intensity the way a sheet's cell holds it", () => {
  assert.deepEqual(parseIntensity("80%", "RPE"), { intensity: 80, intensityMax: null, intensityType: "PERCENT" });
  assert.deepEqual(parseIntensity("@7,5", "PERCENT"), { intensity: 7.5, intensityMax: null, intensityType: "RPE" });
  assert.deepEqual(parseIntensity("RPE 8", "PERCENT"), { intensity: 8, intensityMax: null, intensityType: "RPE" });
  assert.deepEqual(parseIntensity("2 rir", "RPE"), { intensity: 2, intensityMax: null, intensityType: "RIR" });
  assert.deepEqual(parseIntensity("100-110 kg", "RPE"), { intensity: 100, intensityMax: 110, intensityType: "WEIGHT" });
  assert.deepEqual(parseIntensity("100", "RANGE"), { intensity: 100, intensityMax: null, intensityType: "WEIGHT" });
  assert.deepEqual(parseIntensity("-10%", "RPE"), { intensity: 10, intensityMax: null, intensityType: "BACKOFF" });
  assert.deepEqual(parseIntensity("78 + 2.5", "PERCENT"), { rampStep: 2.5, intensity: 78, intensityMax: null });
  assert.deepEqual(parseIntensity("", "RPE"), { intensity: null });
});

test("turns away what no intensity is", () => {
  assert.equal(parseIntensity("78", "RPE"), null);
  assert.equal(parseIntensity("@11", "PERCENT"), null);
  assert.equal(parseIntensity("heavy", "PERCENT"), null);
  assert.deepEqual(parseIntensity("78", "PERCENT"), { intensity: 78, intensityMax: null });
});

test("a new kind of intensity keeps only a number that still means the same", () => {
  const pct = { intensityType: "PERCENT", intensity: 78, intensityMax: null } as const;
  const rpe = { intensityType: "RPE", intensity: 7, intensityMax: null } as const;
  assert.deepEqual(fitIntensity(pct, { intensityType: "RPE" }), { intensityType: "RPE", intensity: null, intensityMax: null });
  assert.deepEqual(fitIntensity(rpe, { intensityType: "PERCENT" }), { intensityType: "PERCENT", intensity: null, intensityMax: null });
  assert.deepEqual(fitIntensity(rpe, { intensityType: "RIR" }), { intensityType: "RIR", intensity: 3, intensityMax: null });
  const range = { intensityType: "RANGE", intensity: 100, intensityMax: 110 } as const;
  assert.deepEqual(fitIntensity(range, { intensity: 105 }), { intensity: 105 });
  assert.deepEqual(fitIntensity(range, { intensityType: "WEIGHT" }), { intensityType: "WEIGHT", intensity: 100 });
  // Typed along with the kind, the number stands; an RPE past 10 never does.
  assert.deepEqual(fitIntensity(pct, { intensityType: "RPE", intensity: 8 }), { intensityType: "RPE", intensity: 8, intensityMax: null });
  assert.deepEqual(fitIntensity(rpe, { intensity: 67 }), { intensity: null });
});
