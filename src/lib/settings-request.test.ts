import assert from "node:assert/strict";
import { test } from "node:test";
import { DEFAULTS, keyRequestsBy, setRequestSettings } from "@/lib/settings";
import { phaseName, tierLabel } from "@/lib/i18n";

/** Phase and tier names come from the coach of this request, not the server-wide defaults. */
test("phaseName and tierLabel read the request's settings", () => {
  const request = {};
  keyRequestsBy(() => request);
  setRequestSettings({
    ...DEFAULTS,
    phaseNames: ["Base", ...DEFAULTS.phaseNames.slice(1)],
    tiers: { ...DEFAULTS.tiers, PRIMARY: { ...DEFAULTS.tiers.PRIMARY, label: "Main" } },
  });
  assert.equal(phaseName(0), "Base");
  assert.equal(tierLabel("PRIMARY"), "Main");
});
