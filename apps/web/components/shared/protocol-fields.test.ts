import { CompletionContext } from "@codemirror/autocomplete";
import { json } from "@codemirror/lang-json";
import { EditorState } from "@codemirror/state";
import { expect, it } from "vitest";

import { protocolCompletion, protocolHint } from "./protocol-fields";

const state = (doc: string) => EditorState.create({ doc, extensions: [json()] });
function fields(text: string) {
  const pos = text.indexOf("|");
  const completion = protocolCompletion(
    new CompletionContext(state(text.replaceAll("|", "")), pos, true),
  );
  return completion?.options.map((option) => option.label);
}

it("offers fields at the right level, never inside a label or a value array", () => {
  expect(fields('[{"_protocol_set_":[], "se|":1}]')).toContain("set_repeats");
  expect(fields('[{"_protocol_set_":[], "se|":1}]')).not.toContain("pulses");
  const nested = fields('[{"_protocol_set_":[{"pu|":[]}]}]');
  expect(nested).toContain("pulses");
  expect(nested).not.toContain("set_repeats");
  expect(fields('[{"pu|":1}]')).toContain("pulse_distance");
  expect(fields('[{"label":"pu|"}]')).toBeUndefined();
  expect(fields('[{"pulses":[1,"pu|"]}]')).toBeUndefined();
  expect(fields('["pu|"]')).toBeUndefined();
});

it("shows units only for a recognized property name", () => {
  const text = '{"pulse_distance":[1000],"label":"pulse_distance"}';
  const doc = state(text);
  expect(protocolHint(doc, 5)?.create().dom).toHaveTextContent("pulse_distance · [1000] µs");
  expect(protocolHint(doc, text.indexOf("label"))).toBeNull();
  expect(protocolHint(doc, text.lastIndexOf("pulse_distance"))).toBeNull();
});
