import { fireEvent, render, screen } from "@testing-library/react-native";
import React from "react";
import { Text } from "react-native";
import { describe, expect, it, vi, beforeEach } from "vitest";
import { PythonRuntimeUnavailableError } from "~/shared/measurements/python-runtime-unavailable-error";

import { MeasurementResult } from "./measurement-result";

const { chartProps, messageProps } = vi.hoisted(() => ({
  chartProps: vi.fn(),
  messageProps: vi.fn(),
}));

vi.mock("~/shared/i18n", () => ({
  useTranslation: () => ({
    t: (key: string, options?: { message?: string }) =>
      options?.message ? `${key}: ${options.message}` : key,
  }),
}));
vi.mock("~/shared/ui/measurement/chart", () => ({
  Chart: (props: { name: string; values: number[] }) => {
    chartProps(props);
    return <Text testID={`chart-${props.name}`}>{props.values.join(",")}</Text>;
  },
}));
vi.mock("~/shared/ui/measurement/macro-messages", () => ({
  MacroMessages: (props: { messages: unknown[] }) => {
    messageProps(props);
    return <Text testID="macro-messages">{JSON.stringify(props.messages)}</Text>;
  },
}));

beforeEach(() => {
  chartProps.mockClear();
  messageProps.mockClear();
});

describe("MeasurementResult", () => {
  it("renders macro values, numeric arrays as charts, and messages", () => {
    const output = {
      chlorophyll: 42,
      trace: [1, 2, 3],
      messages: { warning: ["Only the first measurement was processed"] },
    };

    render(<MeasurementResult rawMeasurement={{ sample: [{ phi2: 0.8 }] }} outputs={[output]} />);

    expect(screen.getByText("chlorophyll")).toBeTruthy();
    expect(screen.getByText("42")).toBeTruthy();
    expect(screen.getByTestId("chart-trace").props.children).toBe("1,2,3");
    expect(chartProps).toHaveBeenCalledTimes(1);
    expect(chartProps).toHaveBeenCalledWith({ name: "trace", values: [1, 2, 3] });
    expect(messageProps).toHaveBeenCalledWith({ messages: [output.messages] });
  });

  it("collapses fields the macro measured no value for behind a count", () => {
    render(
      <MeasurementResult
        rawMeasurement={{}}
        outputs={[{ orientation_valid: false, compass_deg: null, pitch_deg: null }]}
      />,
    );

    // The one real value stays visible; the two empties are summarised.
    expect(screen.getByText("false")).toBeTruthy();
    expect(screen.getByText("measurementFlow:result.emptyFields")).toBeTruthy();
    expect(screen.queryByText("compass_deg")).toBeNull();
  });

  it("says the macro measured nothing when every field is empty", () => {
    render(<MeasurementResult rawMeasurement={{}} outputs={[{ compass_deg: null }]} />);

    expect(screen.getByText("measurementFlow:result.allFieldsEmpty")).toBeTruthy();
  });

  it("keeps structured output reachable instead of dropping it", () => {
    render(<MeasurementResult rawMeasurement={{}} outputs={[{ order: ["a", "b"] }]} />);

    expect(screen.getByText("measurementFlow:result.structuredFields")).toBeTruthy();
  });

  it("renders the failure the caller reports instead of any result", () => {
    render(
      <MeasurementResult
        rawMeasurement={{ sample: [] }}
        outputs={undefined}
        error={new Error("Macro input rejected: empty-envelope")}
      />,
    );

    expect(
      screen.getByText(
        "measurementFlow:result.processingError: Macro input rejected: empty-envelope",
      ),
    ).toBeTruthy();
    expect(chartProps).not.toHaveBeenCalled();
    expect(messageProps).not.toHaveBeenCalled();
  });

  it("explains a missing Python runtime instead of reporting a processing error", () => {
    render(
      <MeasurementResult
        rawMeasurement={{ sample: [] }}
        outputs={undefined}
        error={new PythonRuntimeUnavailableError("Pyodide failed to load")}
      />,
    );

    expect(screen.getByText("measurementFlow:result.pythonRuntimeUnavailable")).toBeTruthy();
    expect(screen.queryByText(/processingError/)).toBeNull();
  });

  it("says so when the macro produced nothing", () => {
    render(<MeasurementResult rawMeasurement={{ phi2: 0.8 }} outputs={[]} />);

    expect(screen.getByText("measurementFlow:result.noDataAvailable")).toBeTruthy();
  });

  it("shows no comment row unless the caller offers one", () => {
    render(<MeasurementResult rawMeasurement={{}} outputs={[]} />);
    expect(screen.queryByText("measurementFlow:result.comment")).toBeNull();

    render(<MeasurementResult rawMeasurement={{}} outputs={[]} onCommentPress={vi.fn()} />);
    expect(screen.getByText("measurementFlow:result.comment")).toBeTruthy();
  });

  it("leads with the first number and the first curve, the ones the lists show", () => {
    render(
      <MeasurementResult
        rawMeasurement={{}}
        outputs={[{ trace: [1, 2, 3], phi2: 0.62, second: [4, 5, 6], lef: 118 }]}
      />,
    );

    expect(screen.getByLabelText("phi2: 0.62")).toBeTruthy();
    // Not listed again among the other values.
    expect(screen.getAllByText("0.62")).toHaveLength(1);
    expect(screen.getByText("118")).toBeTruthy();
    expect(chartProps.mock.calls.map(([props]) => props.name)).toEqual(["trace", "second"]);
  });

  it("keeps the raw data folded away until it is asked for", () => {
    render(<MeasurementResult rawMeasurement={{ device_id: "mock-1" }} outputs={[{ phi2: 1 }]} />);
    expect(screen.queryByText(/mock-1/)).toBeNull();

    fireEvent.press(screen.getByText("measurementFlow:result.tabRaw"));
    expect(screen.getByText(/mock-1/)).toBeTruthy();
  });
});
