import assert from "node:assert/strict";
import { test } from "node:test";
import { angleAt, cleanShapes, MAX_SHAPES, parseShapes } from "@/lib/video-notes";

test("cleanShapes keeps good shapes and drops bad ones", () => {
    const out = cleanShapes([
      { kind: "line", color: "#ff3b30", pts: [[0, 0], [1, 1]] },
      { kind: "line", color: "#ff3b30", pts: [[0, 0]] },
      { kind: "star", color: "#ff3b30", pts: [[0, 0], [1, 1]] },
      { kind: "pen", color: "red", pts: [[0, 0]] },
      { kind: "pen", color: "#ffffff", pts: [[2, 0], [0.5, 0.5]] },
    ]);
    assert.deepEqual(out, [
      { kind: "line", color: "#ff3b30", pts: [[0, 0], [1, 1]] },
      { kind: "pen", color: "#ffffff", pts: [[0.5, 0.5]] },
    ]);
});
test("cleanShapes caps the count and survives junk", () => {
    const shape = { kind: "pen", color: "#ffffff", pts: [[0.1, 0.1]] };
    assert.equal(cleanShapes(Array(MAX_SHAPES + 5).fill(shape)).length, MAX_SHAPES);
    assert.deepEqual(cleanShapes("x"), []);
    assert.deepEqual(parseShapes("{nope"), []);
    assert.deepEqual(parseShapes(null), []);
});

test("angle needs three points and measures in frame pixels", () => {
  assert.equal(cleanShapes([{ kind: "angle", color: "#ffffff", pts: [[0, 0], [1, 1]] }]).length, 0);
  assert.equal(cleanShapes([{ kind: "angle", color: "#ffffff", pts: [[0, 0], [1, 1], [1, 0]] }]).length, 1);
  assert.equal(Math.round(angleAt([0.5, 0], [0.5, 0.5], [1, 0.5], 1)), 90);
  // Same points in a 2:1 frame: 0.25 across is 0.5 up, so the corner is a 45 degree one.
  assert.equal(Math.round(angleAt([0.5, 0], [0.5, 0.5], [0.75, 0], 2)), 45);
});
