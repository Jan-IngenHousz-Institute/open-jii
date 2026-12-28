import { randomUUID } from "node:crypto";

import { contract } from "@repo/api/contract";
import { withAssistantEvent } from "@repo/api/domains/assistant/assistant-answer";
import type {
  AssistantAnswer,
  AssistantChartPart,
  AssistantThread,
} from "@repo/api/domains/assistant/assistant.schema";
import type { ExperimentDataResponse } from "@repo/api/domains/experiment/data/experiment-data.schema";
import {
  chartDataRequest,
  chartReadOf,
} from "@repo/api/domains/experiment/visualizations/chart-data-request";
import type { ExperimentVisualization } from "@repo/api/domains/experiment/visualizations/experiment-visualizations.schema";
import { assistantTurns, eq } from "@repo/database";

import { AnalyticsAdapter } from "../../common/modules/analytics/analytics.adapter";
import { AssistantOperations } from "../../common/modules/mcp/services/dispatch/assistant-operations";
import { AnswerClient } from "../../test/assistant/answer-client";
import { useScriptedModel } from "../../test/assistant/scripted-model";
import type { ScriptedCall } from "../../test/assistant/scripted-model";
import { TestHarness } from "../../test/test-harness";
import type { SuperTestResponse } from "../../test/test-harness";

const app = TestHarness.App;

const TABLE = "m10";
const TREATMENTS = ["control", "drought", "shade"];

/** 40 leaves per treatment, whose Phi2 averages 0.7, 0.5 and 0.6. */
const READINGS = Array.from({ length: 120 }, (_, index) => ({
  phi2: [0.7, 0.5, 0.6][index % 3] + (index % 2 ? 0.05 : -0.05),
  treatment: TREATMENTS[index % 3],
  light: 100 + index,
  never_measured: null,
  constant: 1,
  leaf_side: index < [15, 45, 54][index % 3] ? "upper" : "lower",
}));

type Source = AssistantChartPart["chart"]["dataConfig"]["dataSources"][number];
const source = (role: Source["role"], columnName: string, rest: Partial<Source> = {}): Source => ({
  ...{ tableName: TABLE, role, columnName },
  ...rest,
});

const averages: AssistantChartPart["chart"] = {
  ...{ name: "Phi2 per treatment", chartFamily: "basic", chartType: "bar" },
  config: { yAxisTitle: "Phi2" },
  dataConfig: {
    tableName: TABLE,
    dataSources: [source("x", "treatment"), source("y", "phi2", { aggregate: "avg" })],
    aggregation: { groupBy: [{ column: "treatment" }] },
  },
};

/** The chart of averages with other settings for its data. */
const withData = (
  data: Partial<AssistantChartPart["chart"]["dataConfig"]>,
  chart: Partial<AssistantChartPart["chart"]> = {},
) => ({ ...averages, ...chart, dataConfig: { ...averages.dataConfig, ...data } });

describe("charts in an answer", () => {
  let userId: string;
  let experimentId: string;
  let researcher: AnswerClient;
  let calls: ScriptedCall[];

  beforeAll(() => app.setup());
  beforeEach(async () => {
    await app.beforeEach();
    userId = await app.createTestUser();
    researcher = new AnswerClient(app, userId);
    calls = useScriptedModel([app]);
    const analytics = app.module.get(AnalyticsAdapter);
    vi.spyOn(analytics, "isFeatureFlagEnabled").mockResolvedValue(true);
    vi.spyOn(analytics, "readEnvironmentFeatureFlag").mockResolvedValue({ isEnabled: true });
    const { experiment } = await app.createExperiment({ name: "Shade trial", userId });
    experimentId = experiment.id;
    await seedReadings(experimentId, userId);
  });
  afterEach(() => {
    for (const call of calls) call.end();
    app.afterEach();
  });
  afterAll(() => app.teardown());

  /** The readings as the feed writes them to the store, with their schema. */
  async function seedReadings(experiment_id: string, user_id: string) {
    const written = { _commit_version: 1, _commit_timestamp: "2027-01-02 00:00:00" };
    await app.store.insert({
      table: "macro_results",
      format: "JSONEachRow",
      values: READINGS.map((reading, index) => ({
        ...{ experiment_id, user_id, id: index + 1, raw_id: index + 1, macro_id: TABLE },
        ...{ timestamp: "2026-10-19 13:00:00", device_name: "MultispeQ-A" },
        ...{ macro_output: reading, macro_output_text: JSON.stringify(reading) },
        ...{ questions_data: {}, annotations: [], ...written },
      })),
    });
    const schema =
      "OBJECT<phi2: DOUBLE, treatment: STRING, light: DOUBLE, never_measured: DOUBLE, constant: DOUBLE, leaf_side: STRING>";
    await app.store.insert({
      table: "payload_schemas",
      format: "JSONEachRow",
      values: [
        {
          ...{ experiment_id, table_type: "macro", identifier: TABLE },
          ...{ payload: "macro_output", schema, _commit_version: 1 },
        },
      ],
    });
  }

  /** Asks, lets the script answer, and gives what the reader got and what was saved. */
  async function answered(script: (call: ScriptedCall) => unknown) {
    const threadId = randomUUID();
    const turnId = randomUUID();
    await researcher.ask(threadId, turnId, "Plot Phi2 per treatment").expect(200);
    await vi.waitFor(() => expect(calls.at(-1)?.request.turnId).toBe(turnId));
    const live = await researcher.watch(threadId, turnId);
    const call = calls[calls.length - 1];
    script(call);
    call.end();
    await live.ended;
    const [stored] = await app.database
      .select()
      .from(assistantTurns)
      .where(eq(assistantTurns.id, turnId));
    return { threadId, call, live, answer: stored.answer as AssistantAnswer };
  }

  const chartsIn = (answer: AssistantAnswer) =>
    answer.flatMap((p) => (p.type === "chart" ? [p] : []));

  const rowsOf = (result: Record<string, unknown>) =>
    (result.result as { data: { rows: Record<string, unknown>[] } }[])[0].data.rows;

  /** The rows of a chart in the panel, read as `useChartData` reads them. */
  async function rowsDrawnBy(chart: AssistantChartPart["chart"]) {
    const read: SuperTestResponse<ExperimentDataResponse> = await app
      .post(app.resolveOrpcPath(contract.experiments.queryExperimentData, { id: experimentId }))
      .withAuth(userId)
      .send({ ...chartDataRequest(chartReadOf(chart)) })
      .expect(200);
    return read.body[0].data?.rows;
  }

  it("draws the chart its editor would, from the rows the model reads", async () => {
    const { threadId, call, live, answer } = await answered((asked) => {
      asked.say("Shade lowers Phi2.").use("draw_chart", { experimentId, chart: averages });
      asked.say(" Control leads 【1】.");
    });

    const [result] = call.results;
    expect(result).not.toHaveProperty("shortened");
    const means = rowsOf(result).map(({ treatment, phi2_avg_s1 }) => [
      treatment,
      Number(phi2_avg_s1).toFixed(2),
    ]);
    expect(means).toEqual([
      ["control", "0.70"],
      ["drought", "0.50"],
      ["shade", "0.60"],
    ]);

    const functions = [{ column: "phi2", function: "avg", alias: "phi2_avg_s1" }];
    const dataConfig = {
      ...averages.dataConfig,
      aggregation: { groupBy: [{ column: "treatment" }], functions },
    };
    expect(answer).toEqual([
      { type: "text", text: "Shade lowers Phi2." },
      { type: "step", step: 1, code: "chart", state: "finished" },
      {
        ...{ type: "source", number: 1 },
        source: {
          ...{ kind: "data", title: "Shade trial", table: TABLE, rows: 3, totalRows: null },
          ...{ path: `/platform/experiments/${experimentId}/data`, filters: [], column: null },
          ...{ filterEvaluatedAt: null, flagged: null, join: null },
          aggregation: {
            groupBy: [{ column: "treatment" }],
            functions: [{ column: "phi2", function: "avg" }],
          },
        },
      },
      { type: "chart", experimentId, chart: { ...averages, dataConfig }, source: 1 },
      { type: "text", text: " Control leads 【1】." },
    ]);
    expect(live.events.reduce<AssistantAnswer>(withAssistantEvent, [])).toEqual(answer);
    const reopened = (await researcher.thread(threadId).expect(200)).body as AssistantThread;
    expect(reopened.turns[0].answer).toEqual(answer);

    // What the panel does with it: read the rows as the chart components do, and save it.
    const [{ chart }] = chartsIn(reopened.turns[0].answer);
    expect(await rowsDrawnBy(chart)).toEqual(rowsOf(result));
    const visualizations = app.resolveOrpcPath(contract.experiments.createExperimentVisualization, {
      id: experimentId,
    });
    expect((await app.get(visualizations).withAuth(userId).expect(200)).body).toEqual([]);
    const saved: SuperTestResponse<ExperimentVisualization> = await app
      .post(visualizations)
      .withAuth(userId)
      .send(chart)
      .expect(201);
    expect(saved.body).toMatchObject(chart);
  });

  it("refuses wrong settings before anything is read", async () => {
    const use = vi.spyOn(app.module.get(AssistantOperations), "use");
    const { call, answer } = await answered((asked) => {
      asked.use("draw_chart", { experimentId, chart: withData({ aggregation: undefined }) });
      asked.say("I could not draw it.");
    });

    expect(call.results[0]).toEqual({
      error: expect.stringContaining("do not hold treatment for the role x") as string,
    });
    expect(use).not.toHaveBeenCalled();
    expect(chartsIn(answer)).toEqual([]);
  });

  it.each([
    [
      "a column that is not there",
      withData({ dataSources: [source("y", "phi_two")], aggregation: undefined }),
      "Use only tables and columns that exist",
    ],
    [
      "a filter on a column that is not there",
      withData({ filters: [{ column: "plot", operator: "equals", value: 1 }] }),
      "Use only tables and columns that exist",
    ],
    [
      "text on a numeric axis",
      withData({ dataSources: [source("y", "treatment")], aggregation: undefined }),
      "type STRING",
    ],
    [
      "a column without values",
      withData({
        dataSources: [
          source("x", "treatment"),
          source("y", "never_measured", { aggregate: "avg" }),
        ],
      }),
      "never_measured holds no value",
    ],
    [
      "a correlation with a column that never varies",
      withData(
        { dataSources: [source("y", "phi2"), source("y", "constant")], aggregation: undefined },
        { chartType: "correlation-matrix", chartFamily: "scientific" },
      ),
      "has no correlation with the other columns",
    ],
    [
      "filters that no row meets",
      withData({ filters: [{ column: "treatment", operator: "equals", value: "frost" }] }),
      "No rows match",
    ],
  ])("says what is wrong and draws nothing for %s", async (_, chart, problem) => {
    const { call, answer } = await answered((asked) => {
      asked.use("draw_chart", { experimentId, chart });
      asked.use("draw_chart", { experimentId, chart: averages }).say("Corrected.");
    });

    const [refused, corrected] = call.results;
    expect(refused).toEqual({ error: expect.stringContaining(problem) as string });
    expect(corrected).toHaveProperty("drawn");
    expect(chartsIn(answer)).toHaveLength(1);
  });

  it.each<[string, AssistantChartPart["chart"], Record<string, unknown>[]]>([
    [
      "a correlation matrix",
      withData(
        { dataSources: [source("y", "phi2"), source("y", "light")], aggregation: undefined },
        { chartType: "correlation-matrix", chartFamily: "scientific" },
      ),
      [{ corr__light__phi2: expect.any(String) as string }],
    ],
    [
      "a heatmap",
      withData(
        {
          dataSources: [
            source("x", "treatment"),
            source("y", "leaf_side"),
            source("z", "phi2", { aggregate: "count" }),
          ],
          aggregation: { groupBy: [{ column: "treatment" }, { column: "leaf_side" }] },
        },
        { chartType: "heatmap", chartFamily: "scientific" },
      ),
      [
        { treatment: "control", leaf_side: "lower", phi2_count_s2: "35" },
        { treatment: "control", leaf_side: "upper", phi2_count_s2: "5" },
        { treatment: "drought", leaf_side: "lower", phi2_count_s2: "25" },
        { treatment: "drought", leaf_side: "upper", phi2_count_s2: "15" },
        { treatment: "shade", leaf_side: "lower", phi2_count_s2: "22" },
        { treatment: "shade", leaf_side: "upper", phi2_count_s2: "18" },
      ],
    ],
  ])("gives the model the numbers of %s", async (_, drawn, rows) => {
    const { call, answer } = await answered((asked) => {
      asked.use("draw_chart", { experimentId, chart: drawn }).say("Drawn.");
    });

    const read = rowsOf(call.results[0]);
    const order = (row: Record<string, unknown>) => JSON.stringify(row);
    const sorted = (list: Record<string, unknown>[] = []) => list.map(order).sort();
    expect(read).toHaveLength(rows.length);
    expect(read).toEqual(expect.arrayContaining(rows));
    expect(sorted(read)).toEqual(sorted(await rowsDrawnBy(chartsIn(answer)[0].chart)));
  });

  it("draws nothing of an experiment the researcher cannot open", async () => {
    const owner = await app.createTestUser();
    const hidden = await app.createExperiment({
      ...{ name: "Moonfern secret", visibility: "private", userId: owner },
    });
    await seedReadings(hidden.experiment.id, owner);

    const { call, answer } = await answered((asked) => {
      asked.use("draw_chart", { experimentId: hidden.experiment.id, chart: averages });
      asked.say("I could not open it.");
    });

    expect(Object.keys(call.results[0])).toEqual(["error"]);
    expect(answer.map(({ type }) => type)).toEqual(["step", "text"]);
  });

  it("gives the model no rows when it cannot read them all, and stops at two charts", async () => {
    const raw = {
      dataSources: averages.dataConfig.dataSources.map(({ aggregate: _, ...rest }) => rest),
      aggregation: undefined,
    };
    const spread = withData(raw, { chartType: "box-plot", chartFamily: "statistical" });
    const { call, answer } = await answered((asked) => {
      for (const chart of [spread, withData(raw, { chartType: "line" }), averages]) {
        asked.use("draw_chart", { experimentId, chart });
      }
      asked.say("Two charts.");
    });

    const [box, line, third] = call.results;
    for (const [index, part] of [box, line].entries()) {
      expect(part).toMatchObject({ drawn: expect.any(String) as string, source: 1 });
      expect(part.shortened).toContain("you get none of them");
      expect(part).not.toHaveProperty("result");
      expect(await rowsDrawnBy(chartsIn(answer)[index].chart)).toHaveLength(120);
    }
    expect(third).toEqual({ error: "This answer has 2 charts already." });
    expect(chartsIn(answer)).toHaveLength(2);
    expect(JSON.stringify(answer)).not.toContain("0.65");
  });

  it("names contributors as the experiment does", async () => {
    const owner = await app.createTestUser({ name: "Synthetic Contributor" });
    const { experiment } = await app.createExperiment({
      ...{ name: "Open trial", visibility: "public", anonymizeContributors: true, userId: owner },
    });
    await seedReadings(experiment.id, owner);

    const { call } = await answered((asked) => {
      const chart = withData({
        dataSources: [source("x", "contributor"), source("y", "phi2", { aggregate: "avg" })],
        aggregation: { groupBy: [{ column: "contributor" }] },
      });
      asked.use("draw_chart", { experimentId: experiment.id, chart }).say("One person.");
    });

    expect(rowsOf(call.results[0])).toHaveLength(1);
    expect(JSON.stringify(call.results[0])).not.toContain("Synthetic Contributor");
  });
});
