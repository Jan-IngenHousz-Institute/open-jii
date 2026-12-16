import type { CompletionContext } from "@codemirror/autocomplete";
import { autocompletion } from "@codemirror/autocomplete";
import { syntaxTree } from "@codemirror/language";
import type { EditorState } from "@codemirror/state";
import { hoverTooltip } from "@codemirror/view";

import { blockFields, headerFields } from "@repo/multispeq-protocol/schedule";

const examples: Record<string, string> = {
  pulse_distance: "[1000] µs",
  pulses: "[10]",
  protocols_delay: "250 ms",
  pulse_length: "[[30]] µs",
  pulsed_lights: "[[3]]",
  detectors: "[[1]]",
  set_repeats: "4",
  v_arrays: "[[1000, 2000]]",
  do_when: "[2, 4] · #2, #4",
  number_samples: "[19]",
  protocols_pre_delay: "100 ms",
  averages_delay: "100 ms",
};
export function protocolCompletion(context: CompletionContext) {
  const word = context.matchBefore(/"[\w_]*$/);
  if (!word || !/[{,]\s*$/.test(context.state.doc.sliceString(0, word.from))) return null;
  const obj = syntaxTree(context.state).resolveInner(word.from, 1).resolve(word.from, 1);
  let parent = obj.parent;
  while (parent && parent.name !== "Object") {
    if (parent.name === "Array") return null;
    parent = parent.parent;
  }
  if (!parent) return null;
  const nested = parent.parent?.parent?.name === "Property";
  const header = context.state.doc.sliceString(parent.from, parent.to).includes('"_protocol_set_"');
  const fields = nested
    ? blockFields
    : header
      ? headerFields
      : [...new Set([...headerFields, ...blockFields])];
  return {
    from: word.from + 1,
    options: fields.map((label) => ({ label, detail: examples[label], type: "property" })),
  };
}

export function protocolHint(state: EditorState, pos: number) {
  const node = syntaxTree(state).resolveInner(pos);
  if (node.name !== "PropertyName") return null;
  const key = state.doc.sliceString(node.from + 1, node.to - 1);
  if (!Object.hasOwn(examples, key)) return null;
  return {
    pos: node.from,
    end: node.to,
    create: () => {
      const dom = document.createElement("code");
      dom.textContent = key + " · " + examples[key];
      return { dom };
    },
  };
}

export const protocolFields = [
  autocompletion({ override: [protocolCompletion] }),
  hoverTooltip((view, pos) => protocolHint(view.state, pos)),
];
