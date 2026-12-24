import { renderHook } from "@/test/test-utils";
import { beforeEach, describe, expect, it, vi } from "vitest";

import type { AssistantSource } from "@repo/api/domains/assistant/assistant.schema";
import {
  zExperimentAggregationFunction,
  zExperimentTimeBucketUnit,
} from "@repo/api/domains/experiment/data/experiment-data.schema";
import type * as I18nServer from "@repo/i18n/server";

import { useDataWords } from "./data-words";

const language = vi.hoisted(() => ({ locale: "en-US" }));

// What the researcher reads is what these tests are about.
vi.mock("@repo/i18n", async () => {
  const { default: initTranslations } =
    await vi.importActual<typeof I18nServer>("@repo/i18n/server");
  const { i18n } = await initTranslations({ locale: "en-US", namespaces: ["assistant"] });
  await i18n.loadLanguages(["de-DE", "nl-NL"]);
  return {
    useTranslation: () => ({
      t: i18n.getFixedT(language.locale, "assistant"),
      i18n: { language: language.locale },
    }),
  };
});

type Source = Pick<Extract<AssistantSource, { kind: "data" }>, "aggregation" | "join">;

const words = (aggregation: Source["aggregation"], join: Source["join"] = null) =>
  renderHook(() => useDataWords({ aggregation, join })).result.current;

const WEATHER: Source["join"] = {
  tableName: "Weather",
  matchColumn: "plot",
  primaryTimeColumn: "time",
  secondaryTimeColumn: "time",
  toleranceMinutes: 5,
};

beforeEach(() => {
  language.locale = "en-US";
});

describe("useDataWords", () => {
  it("says what was calculated and what it was grouped by", () => {
    const mean = { column: "phi2", function: "avg" } as const;
    const groupBy = [{ column: "line" }, { column: "treatment" }];
    const rows = { column: "*", function: "count" } as const;
    const said = (aggregation: Source["aggregation"]) => words(aggregation).calculated;

    expect(said({ functions: [mean], groupBy })).toBe("mean of phi2 by line and treatment");
    expect(
      said({ functions: [mean, rows], groupBy: [{ column: "time", timeBucket: "day" }] }),
    ).toBe("mean of phi2 and number of rows by time (per day)");
    expect(said({ functions: [{ column: "phi2", function: "corr", secondColumn: "light" }] })).toBe(
      "correlation of phi2 with light",
    );
    expect(said({ groupBy })).toBe("grouped by line and treatment");
    expect(said(null)).toBe("");
  });

  it("tells the latest value by one column from the latest by another", () => {
    const latest = (orderColumn: string) =>
      words(
        {
          functions: [{ column: "phi2", function: "latest", orderColumn }],
          groupBy: [{ column: "line" }],
        },
        WEATHER,
      ).calculated;

    expect(latest("sampled_at")).toBe("latest value of phi2 (ordered by sampled_at) by line");
    expect(latest("second__time")).toBe(
      "latest value of phi2 (ordered by time from Weather) by line",
    );
  });

  it("names the group that a value is compared within", () => {
    const change = {
      column: "phi2",
      function: "change_from_previous",
      orderColumn: "time",
    } as const;

    expect(words({ functions: [change] }).calculated).toBe(
      "change of phi2 from the previous row (ordered by time)",
    );
    expect(words({ functions: [{ ...change, partitionColumn: "plant" }] }).calculated).toBe(
      "change of phi2 from the previous row per plant (ordered by time)",
    );
  });

  it("counts groups only where rows were grouped", () => {
    expect(words({ groupBy: [{ column: "line" }] }).isGrouped).toBe(true);
    expect(words({ functions: [{ column: "phi2", function: "avg" }] }).isGrouped).toBe(false);
  });

  it("names a column as a researcher knows it, and keeps a dot that belongs to its name", () => {
    const { nameOf } = words(null);
    expect(
      ["contributor.name", "device.serial_number", "Plant.ID", "second__x"].map(nameOf),
    ).toEqual(["contributor", "device", "Plant.ID", "second__x"]);
    expect(words(null, WEATHER).nameOf("second__air_temp")).toBe("air_temp from Weather");
  });

  it.each(["en-US", "de-DE", "nl-NL"])("has words for every calculation and period in %s", (to) => {
    language.locale = to;
    const said = [
      ...zExperimentAggregationFunction.options.map((name) =>
        words({ functions: [{ column: "phi2", function: name, secondColumn: "light" }] }),
      ),
      ...zExperimentTimeBucketUnit.options.map((timeBucket) =>
        words({ groupBy: [{ column: "time", timeBucket }] }),
      ),
    ].map(({ calculated }) => calculated);

    expect(new Set(said).size).toBe(said.length);
    expect(said.filter((text) => /sources\.|\{\{/.test(text))).toEqual([]);
  });
});
