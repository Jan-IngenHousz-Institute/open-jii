import { createExperimentDashboard, createFilterWidget, createTableWidget } from "@/test/factories";
import { server } from "@/test/msw/server";
import { act, fireEvent, render, screen, waitFor } from "@/test/test-utils";
import type { ReactNode } from "react";
import { FormProvider, useForm } from "react-hook-form";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { contract } from "@repo/api/contract";
import {
  DISTINCT_VALUES_MAX_LIMIT,
  MAX_DASHBOARD_FILTERS,
} from "@repo/api/domains/experiment/data/experiment-data.schema";

import { AutosaveIndicator } from "../../../shared/autosave/autosave-indicator";
import { AutosaveStatusProvider } from "../../../shared/autosave/autosave-status-context";
import type { DashboardFormValues } from "../../dashboard-form-shell";
import { useDashboardAutosave } from "./use-dashboard-autosave";

function defaults(): DashboardFormValues {
  return {
    name: "Untitled",
    description: "",
    layout: { columns: 12, rowHeight: 80, gap: 16 },
    widgets: [],
  };
}

function Wrapper({ enabled, children }: { enabled?: boolean; children: ReactNode }) {
  const form = useForm<DashboardFormValues>({ defaultValues: defaults() });
  return (
    <AutosaveStatusProvider>
      <FormProvider {...form}>
        <Inner form={form} enabled={enabled}>
          {children}
        </Inner>
      </FormProvider>
    </AutosaveStatusProvider>
  );
}

function Inner({
  form,
  enabled,
  children,
}: {
  form: ReturnType<typeof useForm<DashboardFormValues>>;
  enabled?: boolean;
  children: ReactNode;
}) {
  useDashboardAutosave({ form, experimentId: "exp-1", dashboardId: "dash-1", enabled });

  const rename = () => form.setValue("name", "Renamed");
  const addWidgets = (widgets: DashboardFormValues["widgets"]) => () =>
    form.setValue("widgets", widgets);

  return (
    <>
      <button type="button" onClick={rename}>
        rename
      </button>
      <button type="button" onClick={addWidgets([deviceFilter(serials(LONG_LIST))])}>
        long default list
      </button>
      <button
        type="button"
        onClick={addWidgets(
          Array.from({ length: MAX_DASHBOARD_FILTERS + 1 }, () => deviceFilter(["SN-1"])),
        )}
      >
        filters past the share
      </button>
      <button
        type="button"
        onClick={addWidgets([
          createTableWidget({
            config: {
              tableName: "raw_data",
              pageSize: 25,
              showTitle: true,
              showDescription: true,
              filters: [{ column: "device_id", operator: "in", value: serials(LONG_LIST) }],
            },
          }),
        ])}
      >
        long table filter
      </button>
      {children}
    </>
  );
}

const LONG_LIST = DISTINCT_VALUES_MAX_LIMIT + 1;

const serials = (count: number) => Array.from({ length: count }, (_, index) => `SN-${index}`);

function deviceFilter(defaultValue: string[]) {
  return createFilterWidget({
    config: { tableName: "raw_data", column: "device_id", operator: "in", defaultValue },
  });
}

describe("useDashboardAutosave", () => {
  beforeEach(() => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("mounts without firing a save on the initial form value", () => {
    const spy = server.mount(contract.experiments.updateExperimentDashboard, {
      status: 200,
      body: createExperimentDashboard({ id: "dash-1" }),
    });

    render(<Wrapper>{null}</Wrapper>);
    expect(spy.called).toBe(false);
  });

  it("saves an edit", async () => {
    const spy = server.mount(contract.experiments.updateExperimentDashboard, {
      status: 200,
      body: createExperimentDashboard({ id: "dash-1" }),
    });

    render(<Wrapper>{null}</Wrapper>);
    fireEvent.click(screen.getByRole("button", { name: "rename" }));
    await act(() => vi.advanceTimersByTimeAsync(1500));

    await waitFor(() => expect(spy.called).toBe(true));
  });

  it("neither saves nor reports a status while disabled", async () => {
    const spy = server.mount(contract.experiments.updateExperimentDashboard, {
      status: 200,
      body: createExperimentDashboard({ id: "dash-1" }),
    });

    render(
      <Wrapper enabled={false}>
        <AutosaveIndicator />
      </Wrapper>,
    );
    fireEvent.click(screen.getByRole("button", { name: "rename" }));
    await act(() => vi.advanceTimersByTimeAsync(1500));

    expect(spy.called).toBe(false);
    expect(screen.queryByText("autosave.saved")).not.toBeInTheDocument();
  });

  it.each(["long default list", "filters past the share", "long table filter"])(
    "refuses to save a dashboard with a %s",
    async (edit) => {
      const spy = server.mount(contract.experiments.updateExperimentDashboard, {
        status: 200,
        body: createExperimentDashboard({ id: "dash-1" }),
      });

      render(
        <Wrapper>
          <AutosaveIndicator />
        </Wrapper>,
      );
      fireEvent.click(screen.getByRole("button", { name: edit }));
      await act(() => vi.advanceTimersByTimeAsync(1500));

      expect(spy.called).toBe(false);
      expect(screen.getByText("autosave.invalid")).toBeInTheDocument();
    },
  );
});
