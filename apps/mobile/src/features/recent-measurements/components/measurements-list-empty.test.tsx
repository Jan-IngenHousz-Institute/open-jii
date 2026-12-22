import { fireEvent, render, screen } from "@testing-library/react-native";
import React from "react";
import { describe, expect, it, vi } from "vitest";

import { MeasurementsListEmpty } from "./measurements-list-empty";

vi.mock("@tanstack/react-query", () => ({ useIsFetching: () => 0 }));
vi.mock("~/shared/i18n", () => ({ useTranslation: () => ({ t: (key: string) => key }) }));

const UPLOADED = "recentMeasurements:list.emptyHintUnsynced";
const onRetry = vi.fn();
const show = (state: { isLoading: boolean; isError: boolean }) =>
  render(<MeasurementsListEmpty filter="unsynced" onRetry={onRetry} {...state} />);

describe("MeasurementsListEmpty", () => {
  it("says that everything is uploaded only after the phone has looked", () => {
    show({ isLoading: false, isError: false });
    expect(screen.getByText(UPLOADED)).toBeTruthy();
  });

  it("does not say so while it is looking", () => {
    show({ isLoading: true, isError: false });
    expect(screen.queryByText(UPLOADED)).toBeNull();
    expect(screen.getByLabelText("common:loading")).toBeTruthy();
  });

  it("says that the readings could not be loaded, and tries again", () => {
    show({ isLoading: false, isError: true });
    expect(screen.queryByText(UPLOADED)).toBeNull();
    expect(screen.getByText("recentMeasurements:readError.title")).toBeTruthy();
    fireEvent.press(screen.getByText("common:retry"));
    expect(onRetry).toHaveBeenCalledOnce();
  });
});
