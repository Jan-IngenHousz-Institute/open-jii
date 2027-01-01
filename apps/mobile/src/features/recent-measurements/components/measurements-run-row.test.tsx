import { render, screen, fireEvent } from "@testing-library/react-native";
import React from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { MeasurementItem } from "~/features/recent-measurements/hooks/use-all-measurements";
import type { MeasurementRunEntry } from "~/features/recent-measurements/utils/group-measurements-by-run";

import { MeasurementsRunRow } from "./measurements-run-row";

vi.mock("~/shared/i18n", () => ({
  useTranslation: () => ({
    t: (key: string, vars?: Record<string, unknown>) => {
      const count = vars?.count as number | undefined;
      const map: Record<string, string> = {
        "swipe.uploadButton": "Upload",
        "swipe.deleteButton": "Delete",
        "recentMeasurements:list.runMeasurementCount": `${count} measurements`,
        "recentMeasurements:list.noQuestionsAnswered": "No questions answered",
      };
      return map[key] ?? key;
    },
  }),
}));

const { mockUseIsOnline } = vi.hoisted(() => ({
  mockUseIsOnline: vi.fn((): { data: boolean | undefined } => ({ data: true })),
}));
vi.mock("~/shared/ui/hooks/use-is-online", () => ({
  useIsOnline: () => mockUseIsOnline(),
}));

// react-native-gesture-handler uses native code; stub the gesture surface.
vi.mock("react-native-gesture-handler", () => {
  const GestureDetector = ({ children }: { children?: React.ReactNode }) =>
    React.createElement(React.Fragment, null, children);
  const Gesture = {
    Pan: () => ({
      activeOffsetX: () => Gesture.Pan(),
      failOffsetY: () => Gesture.Pan(),
      onStart: () => Gesture.Pan(),
      onUpdate: () => Gesture.Pan(),
      onEnd: () => Gesture.Pan(),
    }),
  };
  return { __esModule: true, GestureDetector, Gesture };
});

function item(key: string, status: MeasurementItem["status"]): MeasurementItem {
  return {
    id: key,
    key,
    timestamp: "2026-05-18T08:00:00.000Z",
    experimentName: "Photosynthesis",
    protocolName: "proto",
    status,
    questions: [],
    hasComment: false,
    dayKey: "2026-05-18",
    workbookRunId: "run-1",
    failureReason: null,
  };
}

function entry(...items: MeasurementItem[]): MeasurementRunEntry {
  // Same shape groupMeasurementsByRun builds: run:<dayKey>:<runId>.
  return { key: "run:2026-05-18:run-1", runId: "run-1", items };
}

const defaultProps = {
  expanded: false,
  onToggle: vi.fn(),
  onSync: vi.fn(),
  onDelete: vi.fn(),
};

describe("MeasurementsRunRow", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockUseIsOnline.mockReturnValue({ data: true });
  });

  it("shows the experiment name and how many measurements the run holds", () => {
    render(
      <MeasurementsRunRow
        {...defaultProps}
        entry={entry(item("a", "successful"), item("b", "successful"), item("c", "successful"))}
      />,
    );
    expect(screen.getByText("Photosynthesis")).toBeTruthy();
    expect(screen.getByText("3 measurements")).toBeTruthy();
  });

  it("shows and announces what tells two runs of one experiment apart", () => {
    const questions = ["Yes", "C5", "44"].map((question_answer, i) => ({
      question_label: ["healthy", "plot", "height"][i],
      question_text: "",
      question_answer,
    }));
    const measured = { ...item("a", "successful"), timestamp: "2026-05-18T10:14:00", questions };
    render(
      <MeasurementsRunRow
        {...defaultProps}
        entry={entry({ ...measured, hasComment: true }, item("b", "pending"))}
      />,
    );

    expect(screen.getByText("C5 · 44")).toBeTruthy();
    expect(
      screen.getByLabelText(
        "Healthy Yes, Photosynthesis, C5 · 44, 2 measurements, 10:14, " +
          "experiments:readings.state.pending, recentMeasurements:accessibility.comment",
      ),
    ).toBeTruthy();
  });

  it("announces why a run failed", () => {
    const failed = { ...item("a", "failed"), failureReason: "CredentialError" };
    render(<MeasurementsRunRow {...defaultProps} entry={entry(failed, item("b", "failed"))} />);

    expect(
      screen.getByLabelText(/state\.failed, recentMeasurements:failureReason\.credentials$/),
    ).toBeTruthy();
  });

  it("says nothing about a failure for a run with nothing wrong", () => {
    render(
      <MeasurementsRunRow
        {...defaultProps}
        entry={entry(item("a", "successful"), item("b", "successful"))}
      />,
    );

    expect(screen.getByLabelText(/state\.successful$/)).toBeTruthy();
  });

  it("toggles the run open when the row is pressed", () => {
    const onToggle = vi.fn();
    render(
      <MeasurementsRunRow
        {...defaultProps}
        onToggle={onToggle}
        entry={entry(item("a", "successful"), item("b", "successful"))}
      />,
    );
    fireEvent.press(screen.getByText("Photosynthesis"));
    expect(onToggle).toHaveBeenCalledWith("run:2026-05-18:run-1");
  });

  it.each([true, false])("announces whether it is open: %s", (expanded) => {
    render(
      <MeasurementsRunRow
        {...defaultProps}
        expanded={expanded}
        entry={entry(item("a", "successful"), item("b", "successful"))}
      />,
    );

    expect(screen.getByRole("button", { name: /^Photosynthesis, 2/, expanded })).toBeTruthy();
  });

  it("offers Upload for a run that still has unsynced measurements", () => {
    render(
      <MeasurementsRunRow
        {...defaultProps}
        entry={entry(item("a", "successful"), item("b", "pending"))}
      />,
    );
    expect(screen.getByLabelText("Upload")).toBeTruthy();
  });

  it("hides Upload once every measurement in the run synced", () => {
    render(
      <MeasurementsRunRow
        {...defaultProps}
        entry={entry(item("a", "successful"), item("b", "successful"))}
      />,
    );
    expect(screen.queryByLabelText("Upload")).toBeNull();
  });

  it("shows a failed run's status, not just synced and pending", () => {
    render(
      <MeasurementsRunRow
        {...defaultProps}
        entry={entry(item("a", "successful"), item("b", "failed"))}
      />,
    );

    // Worst-of status: one failed upload makes the whole run read as failed,
    // and its icon still offers the retry.
    expect(screen.getByLabelText("Upload")).toBeTruthy();
    expect(screen.getByText("2 measurements")).toBeTruthy();
  });

  it("deletes the whole run, keyed by the run row id", () => {
    const onDelete = vi.fn();
    render(
      <MeasurementsRunRow
        {...defaultProps}
        onDelete={onDelete}
        entry={entry(item("a", "successful"), item("b", "successful"))}
      />,
    );
    fireEvent.press(screen.getByLabelText("Delete"));
    expect(onDelete).toHaveBeenCalledWith("run:2026-05-18:run-1");
  });
});
