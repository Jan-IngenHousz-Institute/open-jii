import assert from "node:assert/strict";
import test from "node:test";

import { pythonRound } from "./python-round.ts";

test("the calculation prints what its Python code returns", () => {
  for (const [glow, flash, printed] of [
    [0.4375, 0.5, "0.12"],
    [0.3125, 0.5, "0.38"],
    [0.1562, 0.3355, "0.53"],
    [0.45, 0.5, "0.1"],
    [0.5, 0.5, "0.0"],
    [0.5625, 0.5, "-0.12"],
  ]) {
    assert.equal(pythonRound((flash - glow) / flash), printed, `${glow} and ${flash}`);
  }
});
