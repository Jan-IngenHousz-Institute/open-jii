import { render, screen } from "@/test/test-utils";
import { expect, it } from "vitest";
import { readDraft } from "~/lib/protocol-draft";

import { schedule } from "@repo/multispeq-protocol/schedule";

import { Timeline, useInspector } from "./protocol-inspector";

function Inspector({ text }: { text: string }) {
  const { inspector } = useInspector(readDraft(text, "multispeq"), "multispeq");
  return inspector;
}

it("keeps a document-wide finding separate from a block label", () => {
  render(<Inspector text='[{},{"label":"Another block"}]' />);
  const issue = screen.getAllByRole("button")[0];
  expect(issue).toHaveTextContent(/line/i);
  expect(issue).not.toHaveTextContent("Another block");
});

it("shows the full timing bar even while the repeat list is paginated", () => {
  const block = {
    pulses: [10],
    pulse_distance: [1000],
    pulsed_lights: [[3]],
    protocols_delay: 250,
  };
  const plan = schedule([{ set_repeats: 8, _protocol_set_: [block] }]);
  render(<Timeline plan={plan} />);
  expect(screen.getAllByTitle("/0/_protocol_set_/0/pulse_distance/0")).toHaveLength(8);
  expect(screen.getAllByTitle("/0/_protocol_set_/0/protocols_delay")).toHaveLength(7);
});
