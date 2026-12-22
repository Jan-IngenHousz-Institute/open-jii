import { fireEvent, render, screen } from "@testing-library/react-native";
import React from "react";
import { describe, expect, it, vi } from "vitest";

import { Chart } from "./chart";

vi.mock("~/shared/i18n", () => ({ useTranslation: () => ({ t: (key: string) => key }) }));
vi.mock("react-native-svg", async () => {
  const { Text, View: Box } = await import("react-native");
  const part = (testID: string) =>
    function Part(props: Record<string, unknown>) {
      return <Box testID={testID} {...props} />;
    };
  return {
    default: part("svg"),
    Circle: part("dot"),
    Line: part("grid"),
    Polyline: part("line"),
    Text: ({ children }: { children: React.ReactNode }) => <Text>{children}</Text>,
  };
});

const layOut = () =>
  fireEvent(screen.getByTestId("chart-plot"), "layout", {
    nativeEvent: { layout: { x: 0, y: 0, width: 320, height: 200 } },
  });

describe("Chart", () => {
  it("writes thousands out, and only shortens what does not fit the axis", () => {
    render(<Chart name="trace" values={[600, 2100]} />);
    layOut();
    expect(screen.getByText("2000")).toBeTruthy();

    screen.unmount();
    render(<Chart name="big" values={[0, 900_000]} />);
    layOut();
    expect(screen.getByText("5.0e5")).toBeTruthy();
  });

  it("breaks the line where a sample is missing", () => {
    render(<Chart name="trace" values={[1, 2, null, 3, 4]} />);
    layOut();
    expect(screen.getAllByTestId("line")).toHaveLength(2);
  });
});
