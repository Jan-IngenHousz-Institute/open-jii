import { fireEvent, render, screen, userEvent } from "@/test/test-utils";
import { useMemo, useState } from "react";
import { expect, it, vi } from "vitest";
import { readDraft } from "~/lib/protocol-draft";

import { schedule } from "@repo/multispeq-protocol/schedule";

import { useInspector } from "./protocol-inspector";
import { Timeline } from "./protocol-timeline";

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

it("shows the full timing bar across collapsed repeats", () => {
  const block = {
    pulses: [10],
    pulse_distance: [1000],
    pulsed_lights: [[3]],
    protocols_delay: 250,
  };
  const plan = schedule([{ set_repeats: 8, _protocol_set_: [block] }]);
  render(<Timeline plan={plan} />);
  const bar = screen.getByRole("button", { name: "iot.preview.timeline" });
  expect(bar.style.backgroundImage.match(/--tone-pulse/g)).toHaveLength(8);
  expect(bar.style.backgroundImage.match(/--chart-3/g)).toHaveLength(7);
});

it("follows a bad reference back to the array that defines it", () => {
  const text =
    '[{"v_arrays":[[314]],"_protocol_set_":[{"pulses":[1],"pulse_distance":["@n0:2"],"pulsed_lights":[[3]]}]}]';
  const jump = vi.fn().mockReturnValue(true);
  function Linked() {
    const { inspector, editorProps } = useInspector(readDraft(text, "multispeq"), "multispeq");
    editorProps.action.current = jump;
    return inspector;
  }
  render(<Linked />);
  fireEvent.click(screen.getByRole("button", { name: "/0/v_arrays/0" }));
  const from = text.indexOf("[314]");
  expect(jump).toHaveBeenCalledWith(text, { from, to: from + 5 }, undefined, true);
});

it("navigates marker-only blocks, identical cycles and the last pulse window of a long draft", async () => {
  const block = {
    label: "Probe",
    pulses: [200, 200],
    pulse_distance: [1000, 1000],
    detectors: [
      [1, 1],
      [1, 1],
    ],
    pulse_length: [
      [30, 30],
      [30, 30],
    ],
    pulsed_lights_brightness: [
      [80, 80],
      [80, 80],
    ],
    nonpulsed_lights_brightness: [[0], [0]],
    pulsed_lights: [
      [3, 10],
      [3, 10],
    ],
  };
  const text = JSON.stringify(
    [
      {
        set_repeats: 2,
        _protocol_set_: [...Array.from({ length: 32 }, () => block), { label: "End", e_time: 0 }],
      },
    ],
    null,
    2,
  );
  expect(text.split("\n").length).toBeGreaterThan(1000);
  const visit = vi.fn();
  const user = userEvent.setup();
  const plan = readDraft(text, "multispeq").plan;
  if (!plan) throw new Error("Missing schedule");
  render(<Timeline plan={plan} visit={visit} />);
  const button = (name: string | RegExp) => screen.getByRole("button", { name });
  await user.selectOptions(screen.getByRole("combobox"), "64");
  expect(visit).toHaveBeenLastCalledWith("/0/_protocol_set_/31/label", false);
  const header = button(/repeat 2 · .*block 32 · Probe/);
  await user.click(header);
  expect(header).toHaveAttribute("aria-expanded", "false");
  await user.click(header);
  await user.click(button(/cycle 2 · .*pulse/));
  expect(visit).toHaveBeenLastCalledWith("/0/_protocol_set_/31/pulse_distance/1", false);
  await user.click(button("iot.preview.block"));
  expect(button("iot.preview.timeline").style.backgroundImage.match(/--tone-pulse/g)).toHaveLength(
    2,
  );
  await user.click(button("iot.preview.cycle"));
  expect(screen.getByText(/1–8 \/ 400/)).toBeVisible();
  fireEvent.change(screen.getByRole("slider"), { target: { value: "392" } });
  expect(screen.getByText(/393–400 \/ 400/)).toBeVisible();
  await user.click(button("iot.preview.nextBlock"));
  expect(button("iot.preview.all")).toHaveAttribute("aria-pressed", "true");
  expect(visit).toHaveBeenLastCalledWith("/0/_protocol_set_/32/label", false);
  expect(button("iot.preview.nextBlock")).toBeDisabled();
  await user.click(button("/0/_protocol_set_/32"));
  expect(visit).toHaveBeenLastCalledWith("/0/_protocol_set_/32/label");
  await user.click(button("iot.preview.previousBlock"));
  expect(visit).toHaveBeenLastCalledWith("/0/_protocol_set_/31/label", false);
});

it("reviews a rename, changes only the key and reverses the change in the same revision", () => {
  const original = '[{"label":"A","pulses":[1],"pulse_distnace":[500],"pulsed_lights":[[3]]}]';
  const ranges: string[] = [];
  function Editable() {
    const [text, change] = useState(original);
    const draft = useMemo(() => readDraft(text, "multispeq"), [text]);
    const { inspector, editorProps } = useInspector(draft, "multispeq");
    editorProps.action.current = (source, { from, to }, insert) => {
      if (source !== text) return false;
      ranges.push(source.slice(from, to));
      if (insert !== undefined) change(source.slice(0, from) + insert + source.slice(to));
      return true;
    };
    return (
      <>
        <output>{text}</output>
        {inspector}
      </>
    );
  }
  render(<Editable />);
  const click = (name: RegExp) => fireEvent.click(screen.getByRole("button", { name }));
  click(/field_unknown/);
  expect(ranges.at(-1)).toBe('"pulse_distnace"');
  click(/preview.review/);
  click(/preview.cancel/);
  expect(screen.queryByText("iot.preview.apply")).toBeNull();
  click(/preview.review/);
  click(/preview.apply/);
  expect(screen.getByRole("status")).toHaveTextContent(
    original.replace("pulse_distnace", "pulse_distance"),
  );
  click(/preview.undo/);
  expect(screen.getByRole("status")).toHaveTextContent(original);
});

it("keeps all ranges accessible without mounting thousands of block or cycle buttons", () => {
  const visit = vi.fn();
  const block = { pulses: [1], pulse_distance: [1000], pulsed_lights: [[3]] };
  const repeated = schedule([{ set_repeats: 502, _protocol_set_: [block] }]);
  const { rerender } = render(<Timeline plan={repeated} visit={visit} />);
  const lastPage = () =>
    fireEvent.change(screen.getByLabelText("iot.preview.range"), { target: { value: "500" } });
  lastPage();
  expect(screen.getByLabelText("iot.preview.goToBlock")).toHaveValue("500");
  expect(screen.getAllByRole("button").length).toBeLessThan(20);
  const bar = screen.getByLabelText("iot.preview.timeline");
  vi.spyOn(bar, "getBoundingClientRect").mockReturnValue(new DOMRect(0, 0, 502, 20));
  fireEvent.click(bar, { clientX: 32, detail: 1 });
  expect(screen.getByLabelText("iot.preview.goToBlock")).toHaveValue("32");
  fireEvent.click(bar, { detail: 0 });
  expect(screen.getByLabelText("iot.preview.goToBlock")).toHaveValue("32");
  rerender(<Timeline plan={schedule([{ ...block, protocol_repeats: 502 }])} visit={visit} />);
  lastPage();
  expect(screen.getByText(/protocol_repeats #502/)).toBeVisible();
  fireEvent.click(screen.getByText("/0/pulse_distance/0"));
  expect(visit).toHaveBeenLastCalledWith("/0/pulse_distance/0");
});
