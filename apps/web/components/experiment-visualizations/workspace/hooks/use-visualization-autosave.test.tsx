import { createVisualization } from "@/test/factories";
import { server } from "@/test/msw/server";
import { act, fireEvent, render, screen, userEvent, waitFor } from "@/test/test-utils";
import type { ReactNode } from "react";
import { FormProvider, useForm, useFormContext } from "react-hook-form";
import { I18nextProvider, useTranslation } from "react-i18next";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { contract } from "@repo/api/contract";
import {
  DISTINCT_VALUES_MAX_LIMIT,
  MAX_CHART_FILTERS,
} from "@repo/api/domains/experiment/data/experiment-data.schema";
import * as translations from "@repo/i18n";

import german from "../../../../../../packages/i18n/locales/de-DE/experimentVisualizations.json";
import { AutosaveIndicator } from "../../../shared/autosave/autosave-indicator";
import { AutosaveStatusProvider } from "../../../shared/autosave/autosave-status-context";
import { lineChartType } from "../../charts/basic/line";
import { chartFormResolver } from "../../charts/chart-config";
import type { ChartFormValues } from "../../charts/chart-config";
import { ReferenceLinesSection } from "../style-sections/reference-lines-section";
import { useVisualizationAutosave } from "./use-visualization-autosave";

const serials = (count: number) => Array.from({ length: count }, (_, index) => `SN-${index}`);

function defaults(overrides: Partial<ChartFormValues> = {}): ChartFormValues {
  return {
    name: "Untitled",
    description: "",
    chartFamily: lineChartType.family,
    chartType: lineChartType.type,
    config: lineChartType.defaultConfig(),
    dataConfig: lineChartType.defaultDataConfig(),
    ...overrides,
  };
}

function Wrapper({
  enabled,
  children,
  initialValues,
}: {
  enabled?: boolean;
  children: ReactNode;
  initialValues?: ChartFormValues;
}) {
  const { t } = translations.useTranslation("experimentVisualizations");
  const form = useForm<ChartFormValues>({
    defaultValues: initialValues ?? defaults(),
    resolver: chartFormResolver,
    mode: "onChange",
    context: { translate: t },
  });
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
  form: ReturnType<typeof useForm<ChartFormValues>>;
  enabled?: boolean;
  children: ReactNode;
}) {
  useVisualizationAutosave({ form, experimentId: "exp-1", visualizationId: "viz-1", enabled });

  const rename = () => form.setValue("name", "Renamed", { shouldDirty: true });

  return (
    <>
      <button type="button" onClick={rename}>
        rename
      </button>
      <button
        type="button"
        onClick={() =>
          form.setValue("dataConfig.join", {
            tableName: "weather",
            matchColumn: "",
            primaryTimeColumn: "",
            secondaryTimeColumn: "",
            toleranceMinutes: 5,
          })
        }
      >
        draft join
      </button>
      <button
        type="button"
        onClick={() =>
          form.setValue("dataConfig.join", {
            tableName: "weather",
            matchColumn: "station",
            primaryTimeColumn: "timestamp",
            secondaryTimeColumn: "timestamp",
            toleranceMinutes: 5,
          })
        }
      >
        complete join
      </button>
      <button
        type="button"
        onClick={() => {
          form.setValue(
            "dataConfig.dataSources",
            [
              { tableName: "t", columnName: "time", role: "x" },
              { tableName: "t", columnName: "value", role: "y", aggregate: "previous" },
            ],
            { shouldDirty: true },
          );
        }}
      >
        incomplete window
      </button>
      <button
        type="button"
        onClick={() =>
          form.setValue("dataConfig.dataSources.1.orderColumn", "time", { shouldDirty: true })
        }
      >
        complete window
      </button>
      <button
        type="button"
        onClick={() =>
          form.setValue("dataConfig.aggregation", {
            groupBy: [{ column: "time", timeBucket: "hour" }],
          })
        }
      >
        bucket window
      </button>
      <button type="button" onClick={() => form.setValue("dataConfig.aggregation", undefined)}>
        remove bucket
      </button>
      {form.formState.errors.dataConfig?.dataSources?.[1]?.orderColumn && (
        <p role="alert">{form.formState.errors.dataConfig.dataSources[1].orderColumn.message}</p>
      )}
      {form.formState.errors.dataConfig?.dataSources?.[1]?.aggregate && (
        <p role="alert">{form.formState.errors.dataConfig.dataSources[1].aggregate.message}</p>
      )}
      <button
        type="button"
        onClick={() =>
          form.setValue("dataConfig.dataSources.1.partitionColumn", "  ", { shouldDirty: true })
        }
      >
        invalid per
      </button>
      <button type="button" onClick={() => form.setValue("name", "", { shouldDirty: true })}>
        empty name
      </button>
      <button
        type="button"
        onClick={() =>
          form.setValue(
            "dataConfig.filters",
            [
              { column: "", operator: "equals", value: "" },
              { column: "temp", operator: "between", value: [1] },
            ],
            { shouldDirty: true },
          )
        }
      >
        invalid filter after draft
      </button>
      <button
        type="button"
        onClick={() =>
          form.setValue(
            "dataConfig.filters",
            [
              {
                column: "device_id",
                operator: "in",
                value: serials(DISTINCT_VALUES_MAX_LIMIT + 1),
              },
            ],
            { shouldDirty: true },
          )
        }
      >
        long filter list
      </button>
      <button
        type="button"
        onClick={() =>
          form.setValue(
            "dataConfig.filters",
            serials(MAX_CHART_FILTERS + 1).map((serial) => ({
              column: "device_id",
              operator: "equals",
              value: serial,
            })),
            { shouldDirty: true },
          )
        }
      >
        filters past the share
      </button>
      {form.formState.errors.name && <p role="alert">{form.formState.errors.name.message}</p>}
      {form.formState.errors.dataConfig?.dataSources?.[1]?.partitionColumn && (
        <p role="alert">
          {form.formState.errors.dataConfig.dataSources[1].partitionColumn.message}
        </p>
      )}
      {form.formState.errors.dataConfig?.filters?.message && (
        <p role="alert">{form.formState.errors.dataConfig.filters.message}</p>
      )}
      <output data-testid="filter-errors">
        {JSON.stringify(form.formState.errors.dataConfig?.filters)}
      </output>
      {children}
    </>
  );
}

function ReferenceLineEditor() {
  const form = useFormContext<ChartFormValues>();
  return <ReferenceLinesSection form={form} flat />;
}

afterEach(() => vi.restoreAllMocks());

describe("useVisualizationAutosave", () => {
  it("saves the entered exclusion list without waiting for column metadata", async () => {
    const spy = server.mount(contract.experiments.updateExperimentVisualization, {
      body: createVisualization({ id: "viz-1" }),
    });
    const filters = [{ column: "dose", operator: "not_in" as const, value: [2, "bad"] }];
    render(
      <Wrapper
        initialValues={defaults({
          dataConfig: {
            tableName: "dose",
            dataSources: [{ tableName: "dose", columnName: "dose", role: "x" }],
            filters,
          },
        })}
      >
        <div />
      </Wrapper>,
    );

    fireEvent.click(screen.getByRole("button", { name: "rename" }));
    await waitFor(
      () => {
        expect(spy.body).toMatchObject({ name: "Renamed", dataConfig: { filters } });
      },
      { timeout: 2500 },
    );
  });

  it("holds incomplete join edits and saves once every matching field is complete", async () => {
    const spy = server.mount(contract.experiments.updateExperimentVisualization, {
      status: 200,
      body: createVisualization({ id: "viz-1" }),
    });
    render(
      <Wrapper>
        <div />
      </Wrapper>,
    );
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "draft join" }));
      await Promise.resolve();
    });
    await act(() => vi.advanceTimersByTimeAsync(1500));
    expect(spy.called).toBe(false);
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "complete join" }));
      await Promise.resolve();
    });
    await act(() => vi.advanceTimersByTimeAsync(1500));
    await waitFor(() => expect(spy.called).toBe(true));
    expect(spy.body).toMatchObject({
      dataConfig: { join: { tableName: "weather", matchColumn: "station", toleranceMinutes: 5 } },
    });
  });

  beforeEach(() => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it("holds a sloped line when its intercept is cleared and saves when zero is entered", async () => {
    const update = server.mount(contract.experiments.updateExperimentVisualization, {
      body: createVisualization({ id: "viz-1" }),
    });
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
    render(
      <Wrapper
        initialValues={defaults({
          config: {
            ...lineChartType.defaultConfig(),
            referenceLines: [{ axis: "sloped", slope: 1, intercept: 3 }],
          },
        })}
      >
        <ReferenceLineEditor />
        <AutosaveIndicator />
      </Wrapper>,
    );

    const intercept = screen.getByRole("spinbutton", {
      name: "workspace.style.referenceLineIntercept",
    });
    await user.clear(intercept);
    expect(intercept).toHaveAccessibleDescription("workspace.style.referenceLineInvalidNumber");
    expect(intercept).toBeInvalid();
    expect(screen.getByText("autosave.invalid")).toBeInTheDocument();
    await act(() => vi.advanceTimersByTimeAsync(1500));
    expect(update.called).toBe(false);

    await user.type(intercept, "0");
    await act(() => vi.advanceTimersByTimeAsync(1500));
    await waitFor(() =>
      expect(update.body).toMatchObject({
        config: { referenceLines: [{ axis: "sloped", slope: 1, intercept: 0 }] },
      }),
    );
    expect(intercept).toBeValid();
    expect(await screen.findByText("autosave.saved")).toBeInTheDocument();
  });

  it("holds incomplete windows and invalid bucket mixes with visible errors, then resumes saving", async () => {
    const spy = server.mount(contract.experiments.updateExperimentVisualization, {
      body: createVisualization({ id: "viz-1" }),
    });
    render(
      <Wrapper>
        <div />
      </Wrapper>,
    );
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "incomplete window" }));
      await Promise.resolve();
    });
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "workspace.shelves.windowOrderRequired",
    );
    await act(() => vi.advanceTimersByTimeAsync(1500));
    expect(spy.called).toBe(false);
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "complete window" }));
      await Promise.resolve();
    });
    await act(() => vi.advanceTimersByTimeAsync(1500));
    await waitFor(() => expect(spy.callCount).toBe(1));
    expect(spy.body).toMatchObject({
      dataConfig: { aggregation: { functions: [{ function: "previous", orderColumn: "time" }] } },
    });
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "bucket window" }));
      await Promise.resolve();
    });
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "workspace.shelves.rowWindowConflict",
    );
    await act(() => vi.advanceTimersByTimeAsync(1500));
    expect(spy.callCount).toBe(1);
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "rename" }));
      await Promise.resolve();
    });
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "remove bucket" }));
      await Promise.resolve();
    });
    await act(() => vi.advanceTimersByTimeAsync(1500));
    await waitFor(() => expect(spy.callCount).toBe(2));
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  it("mounts without firing a save on the initial form value", () => {
    const spy = server.mount(contract.experiments.updateExperimentVisualization, {
      status: 200,
      body: createVisualization({ id: "viz-1" }),
    });

    render(
      <Wrapper>
        <div />
      </Wrapper>,
    );
    expect(spy.called).toBe(false);
  });

  it.each(["long filter list", "filters past the share"])(
    "refuses to save a %s and says what a chart takes",
    async (edit) => {
      const spy = server.mount(contract.experiments.updateExperimentVisualization, {
        status: 200,
        body: createVisualization({ id: "viz-1" }),
      });
      render(
        <Wrapper>
          <AutosaveIndicator />
        </Wrapper>,
      );
      await act(async () => {
        fireEvent.click(screen.getByRole("button", { name: edit }));
        await Promise.resolve();
      });
      await act(() => vi.advanceTimersByTimeAsync(1500));

      expect(await screen.findByRole("alert")).toHaveTextContent(
        "workspace.validation.filtersPastReadLimits",
      );
      expect(screen.getByText("autosave.invalid")).toBeInTheDocument();
      expect(spy.called).toBe(false);
    },
  );

  it("saves an edit", async () => {
    const spy = server.mount(contract.experiments.updateExperimentVisualization, {
      status: 200,
      body: createVisualization({ id: "viz-1" }),
    });

    render(
      <Wrapper>
        <div />
      </Wrapper>,
    );
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "rename" }));
      await Promise.resolve();
    });
    await act(() => vi.advanceTimersByTimeAsync(1500));

    await waitFor(() => expect(spy.called).toBe(true));
  });

  it("neither saves nor reports a status while disabled", async () => {
    const spy = server.mount(contract.experiments.updateExperimentVisualization, {
      status: 200,
      body: createVisualization({ id: "viz-1" }),
    });

    render(
      <Wrapper enabled={false}>
        <AutosaveIndicator />
      </Wrapper>,
    );
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "incomplete window" }));
      await Promise.resolve();
    });
    await act(() => vi.advanceTimersByTimeAsync(1500));

    expect(spy.called).toBe(false);
    expect(screen.queryByText("autosave.saved")).not.toBeInTheDocument();
    expect(screen.queryByText("autosave.invalid")).not.toBeInTheDocument();
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });
});

it("translates Ordered by, Per and required names into German", async () => {
  const { createInstance } = await vi.importActual<typeof translations>("@repo/i18n");
  const i18n = createInstance();
  await i18n.init({
    lng: "de-DE",
    defaultNS: "experimentVisualizations",
    resources: { "de-DE": { experimentVisualizations: german } },
    interpolation: { escapeValue: false },
  });
  vi.spyOn(translations, "useTranslation").mockImplementation(
    (ns = "experimentVisualizations", options = {}) => useTranslation(ns, options),
  );
  render(
    <I18nextProvider i18n={i18n}>
      <Wrapper>
        <div />
      </Wrapper>
    </I18nextProvider>,
  );
  await act(async () => {
    fireEvent.click(screen.getByRole("button", { name: "incomplete window" }));
    await Promise.resolve();
  });
  expect(await screen.findByRole("alert")).toHaveTextContent(
    german.workspace.shelves.windowOrderRequired,
  );
  await act(async () => {
    fireEvent.click(screen.getByRole("button", { name: "complete window" }));
    await Promise.resolve();
  });
  await act(async () => {
    fireEvent.click(screen.getByRole("button", { name: "invalid per" }));
    await Promise.resolve();
  });
  expect(await screen.findByRole("alert")).toHaveTextContent(
    german.workspace.shelves.windowPerInvalid,
  );
  await act(async () => {
    fireEvent.click(screen.getByRole("button", { name: "empty name" }));
    await Promise.resolve();
  });
  expect(await screen.findByText(german.workspace.validation.nameRequired)).toBeInTheDocument();
  vi.restoreAllMocks();
});

it("reports sanitized filter failures at the section instead of a shifted form row", async () => {
  render(
    <Wrapper>
      <div />
    </Wrapper>,
  );
  await act(async () => {
    fireEvent.click(screen.getByRole("button", { name: "invalid filter after draft" }));
    await Promise.resolve();
  });
  expect(await screen.findByRole("alert")).toHaveTextContent("workspace.validation.invalidFilters");
  expect(screen.getByTestId("filter-errors")).toHaveTextContent('"type":"custom"');
  expect(screen.getByTestId("filter-errors")).not.toHaveTextContent('"0"');
});

it("explains an invalid draft even before untouched field errors are shown", async () => {
  render(
    <Wrapper initialValues={defaults({ name: "" })}>
      <AutosaveIndicator />
    </Wrapper>,
  );
  expect(await screen.findByText("autosave.invalid")).toBeInTheDocument();
  expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  expect(screen.queryByText("autosave.saving")).not.toBeInTheDocument();
});
