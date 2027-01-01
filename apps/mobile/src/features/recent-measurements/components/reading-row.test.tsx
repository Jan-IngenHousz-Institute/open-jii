import { fireEvent, render, screen } from "@testing-library/react-native";
import React from "react";
import { describe, expect, it, vi } from "vitest";
import { readingName } from "~/shared/composition/reading-row";
import { thinTrace } from "~/shared/measurements/reading-preview";
import type { ReadingPreview } from "~/shared/measurements/reading-preview";

import { MeasurementItem } from "./measurement-item";
import { tracePaths } from "./reading-curve";

const previews: Record<string, ReadingPreview> = {
  a: { trace: { name: "PAM", values: [1, 3, 5] }, value: { name: "Yield", value: "0.61" } },
  b: { trace: { name: "Absorbance", values: [4, 2, 1] } },
  c: { value: { name: "PAR", value: "0" } },
};

vi.mock("~/shared/hooks/use-reading-preview", () => ({
  useReadingPreview: (id: string) => previews[id],
}));
vi.mock("~/shared/i18n", () => ({
  useTranslation: () => ({
    t: (key: string, args?: { name: string }) => args?.name ?? key,
  }),
}));

const answer = (question_label: string, question_answer: string) => ({
  question_label,
  question_text: "Which one?",
  question_answer,
});

const row = {
  experimentName: "Barley",
  protocolName: "Light response",
  timestamp: "2026-10-12T10:14:00",
  status: "successful" as const,
  questions: [answer("plot", "016")],
};

describe("reading row", () => {
  it("uses the workbook label, leaving an answer that already names itself alone", () => {
    expect(readingName(row.questions)).toBe("Plot 016");
    expect(readingName([answer("plot", "Plot-7")])).toBe("Plot-7");
    expect(readingName([answer("plot", " "), answer("leaf_color", "Green")])).toBe(
      "Leaf color Green",
    );
    expect(readingName([answer("", "B03")])).toBe("B03");
    expect(readingName([])).toBe("");
  });

  it("breaks both the line and fill across gaps, and centers flat readings", () => {
    const paths = tracePaths([3, 5, null, NaN, 2, 1]);
    expect(paths.stroke.match(/M/g)).toHaveLength(2);
    expect(paths.area.match(/Z/g)).toHaveLength(2);
    expect(tracePaths([0, 0]).stroke).toBe("M1.0 22.0L135.0 22.0");
    expect(tracePaths([null, null]).stroke).toBe("");
  });

  it("does not draw a long curve through a single missing sample", () => {
    const lines = (missing: number[]) => {
      const values = Array.from({ length: 5000 }, (_, i) => (missing.includes(i) ? null : i % 7));
      const thinned = thinTrace(values);
      return thinned && tracePaths(thinned).stroke.match(/M/g)?.length;
    };
    expect(lines([])).toBe(1);
    // In the middle of a stretch, on the edge between two, and at both.
    expect(lines([2500])).toBe(2);
    expect(lines([238])).toBe(2);
    expect(lines([237, 238, 2500])).toBe(3);
  });

  it("recycles a row across different curves, a zero value, then an older reading", () => {
    const press = vi.fn();
    const { rerender } = render(<MeasurementItem {...row} id="a" onPress={press} />);
    expect(screen.getByLabelText(/Plot 016, Barley, 10:14, PAM, Yield 0.61/)).toBeTruthy();
    expect(screen.getByText("Yield 0.61")).toBeTruthy();
    rerender(<MeasurementItem {...row} id="b" onPress={press} />);
    expect(screen.getByLabelText(/Absorbance/)).toBeTruthy();
    expect(screen.queryByLabelText(/PAM/)).toBeNull();
    expect(screen.queryByText("Yield 0.61")).toBeNull();
    fireEvent.press(screen.getByText("Plot 016"));
    expect(press).toHaveBeenCalledWith("b");
    rerender(<MeasurementItem {...row} id="c" />);
    expect(screen.getByText("0")).toBeTruthy();
    expect(screen.getByText("PAR")).toBeTruthy();
    expect(screen.queryByLabelText(/Absorbance/)).toBeNull();
    rerender(<MeasurementItem {...row} id="old" questions={[]} />);
    expect(screen.queryByText("0")).toBeNull();
    expect(screen.getByText("Light response")).toBeTruthy();
  });

  it.each([
    ["a curve and a number", "a", /Healthy Yes, Barley, C5 · 44, 10:14, PAM, Yield 0.61/],
    ["a number", "c", /Healthy Yes, Barley, C5 · 44, 10:14, PAR 0/],
  ])("shows the other answers next to %s", (_, id, spoken) => {
    const questions = [answer("healthy", "Yes"), answer("plot", "C5"), answer("", "44")];
    render(<MeasurementItem {...row} id={id} questions={questions} />);

    expect(screen.getByText("Healthy Yes")).toBeTruthy();
    expect(screen.getByText("C5 · 44")).toBeTruthy();
    expect(screen.getByLabelText(spoken)).toBeTruthy();
  });

  it("keeps the answer in a survey and leaves out the redundant experiment name on its own page", () => {
    render(
      <MeasurementItem
        {...row}
        id="survey"
        inExperiment
        protocolName="questions"
        questions={[answer("Leaf", "A2"), answer("Color", "Yellow")]}
      />,
    );
    expect(screen.getByText("Leaf A2")).toBeTruthy();
    expect(screen.getByText("Yellow")).toBeTruthy();
    expect(screen.queryByText("Barley")).toBeNull();
  });

  it("keeps the result and announces the reason when the upload failed", () => {
    render(
      <MeasurementItem
        {...row}
        id="a"
        status="failed"
        hasComment
        failureReason="CredentialError"
      />,
    );
    expect(
      screen.getByLabelText(/PAM, Yield 0.61, .*state.failed, .*credentials, .*comment/),
    ).toBeTruthy();
  });
});
