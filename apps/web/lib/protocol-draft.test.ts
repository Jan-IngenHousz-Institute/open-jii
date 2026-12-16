import { expect, it } from "vitest";

import { checkProtocol } from "@repo/api/domains/protocol/protocol-validator";

import { readDraft } from "./protocol-draft";

it.each([0, 2])("matches server paths to exact key/value ranges at indentation %i", (indent) => {
  const item = { label: "B", pulse_distnace: [3000], pulsed_lights: [[11]] };
  const code = [{ _protocol_set_: [{ label: "A", pulse_distance: [10] }, item] }];
  const text = JSON.stringify(code, null, indent);
  const draft = readDraft(text, "multispeq");
  const { issues } = checkProtocol(code, "multispeq");
  expect(draft.issues.map((i) => i.path)).toEqual(issues.map((i) => i.path));
  expect(draft.issues.map((i) => text.slice(i.from, i.to))).toEqual(['"pulse_distnace"', "11"]);
  expect(draft.issues[0].suggestion).toBe("pulse_distance");
  expect(draft.value).toEqual(code);
  expect(readDraft(text, "multispeq", true).value).toBeUndefined();
  expect(readDraft(text, "ambit", true).issues).toEqual([]);
});
it("marks the second escaped duplicate, with no schedule or stale save value", () => {
  const text = String.raw`[{"pulses":[1],"puls\u0065s":[2]}]`;
  const draft = readDraft(text, "multispeq");
  expect(draft.value).toBeUndefined();
  expect(draft.plan).toBeUndefined();
  expect(draft.issues[0]).toMatchObject({ key: "duplicate", from: text.lastIndexOf('"p') });
  expect(readDraft(text.slice(0, -1), "multispeq").issues).toHaveLength(1);
});
