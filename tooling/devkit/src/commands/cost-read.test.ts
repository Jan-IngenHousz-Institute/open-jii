import { describe, expect, it, vi } from "vitest";

import type { AccountCharge, BillReader } from "../lib/aws.ts";
import type { Warehouse } from "../lib/databricks.ts";
import {
  BILLING_STATEMENT,
  accountBills,
  monthWindow,
  parseArgs,
  pipelineNames,
  readBill,
  summaryOf,
  workspaceBills,
} from "./cost-read.ts";
import type { BillSources } from "./cost-read.ts";

const NOVEMBER = { month: "2026-11", from: "2026-11-01", to: "2026-12-01", hasEnded: true };

const CHARGES: AccountCharge[] = [
  { accountId: "111", accountName: "Prod", recordType: "Usage", usd: 2132.404 },
  { accountId: "111", accountName: "Prod", recordType: "Tax", usd: 447.8 },
  { accountId: "222", accountName: "Payer", recordType: "Usage", usd: 6475 },
  { accountId: "222", accountName: "Payer", recordType: "Tax", usd: 1360 },
  { accountId: "222", accountName: "Payer", recordType: "Credit", usd: -2.5 },
];

const BILLING_ROWS = [
  [
    "10",
    "prod-workspace",
    "SQL",
    "warehouse",
    "wh-1",
    "Backend API",
    "1147.00",
    "0",
    "2919.25",
    "3095.39",
  ],
  [
    "10",
    "prod-workspace",
    "DLT",
    "pipeline",
    "aaaaaaaa-1111",
    null,
    "1079.84",
    "0",
    "2919.25",
    "3095.39",
  ],
  [
    "10",
    "prod-workspace",
    "DLT",
    "pipeline",
    "bbbbbbbb-2222",
    null,
    "692.41",
    "0",
    "2919.25",
    "3095.39",
  ],
  [
    "20",
    "dev-workspace",
    "JOBS",
    "job",
    "501",
    "Heartbeat export",
    "175.74",
    "0",
    "176.14",
    "3095.39",
  ],
  [
    "20",
    "dev-workspace",
    "PREDICTIVE_OPTIMIZATION",
    null,
    null,
    null,
    "0.40",
    "0",
    "176.14",
    "3095.39",
  ],
  ["30", "system-workspace", "SQL", null, null, null, "0.00", "0", "0.00", "3095.39"],
];

const METRICS_PIPELINE = new Map([["aaaaaaaa-1111", "Metrics pipeline"]]);

function sources(overrides: Partial<BillSources> = {}): BillSources {
  return {
    bill: {
      charges: vi
        .fn<BillReader["charges"]>()
        .mockResolvedValue({ charges: CHARGES, isEstimated: false }),
    },
    warehouse: { rows: vi.fn<Warehouse["rows"]>().mockResolvedValue(BILLING_ROWS) },
    pipelines: () => Promise.resolve(METRICS_PIPELINE),
    awsProfile: "openjii-mgmt",
    databricksProfile: "dev",
    pipelineProfiles: ["dev"],
    ...overrides,
  };
}

describe("parseArgs", () => {
  it("needs a warehouse and defaults the profiles", () => {
    expect(() => parseArgs([])).toThrow("--warehouse is required");
    expect(parseArgs(["--warehouse", "abc"])).toEqual({
      month: null,
      warehouse: "abc",
      awsProfile: "openjii-mgmt",
      databricksProfile: "dev",
      pipelineProfiles: ["dev"],
      output: null,
    });
  });

  it("names pipelines from every profile listed", () => {
    const parsed = parseArgs([
      "--warehouse",
      "abc",
      "--databricks-profile",
      "work-dev",
      "--pipeline-profiles",
      "work-dev,work-prod",
    ]);

    expect(parsed.pipelineProfiles).toEqual(["work-dev", "work-prod"]);
  });

  it("refuses a month that is not a year and a month", () => {
    expect(() => parseArgs(["--warehouse", "abc", "--month", "2026-13"])).toThrow("as in 2026-11");
    expect(() => parseArgs(["--warehouse", "abc", "--month", "november"])).toThrow("as in 2026-11");
  });

  it("refuses an argument it does not know, so a misspelt month is not read as the default", () => {
    expect(() => parseArgs(["--warehouse", "abc", "--month=2026-10"])).toThrow(
      "Unknown argument --month=2026-10",
    );
    expect(() => parseArgs(["--warehouse", "abc", "2026-10"])).toThrow("Unknown argument 2026-10");
  });

  it("refuses an option given twice, so the second value is not dropped unread", () => {
    expect(() =>
      parseArgs(["--warehouse", "abc", "--month", "2026-10", "--month", "2026-13"]),
    ).toThrow("--month is given twice");
  });

  it("leaves out an empty entry in the pipeline profiles", () => {
    const parsed = parseArgs(["--warehouse", "abc", "--pipeline-profiles", "work-dev,"]);

    expect(parsed.pipelineProfiles).toEqual(["work-dev"]);
  });

  it("reads past the separator the root alias passes through", () => {
    expect(parseArgs(["--", "--warehouse", "abc", "--month", "2026-10"]).month).toBe("2026-10");
  });
});

describe("monthWindow", () => {
  it("reads the month before this one by default, across a new year too", () => {
    expect(monthWindow(null, new Date("2026-12-08T12:00:00Z"))).toEqual(NOVEMBER);
    expect(monthWindow(null, new Date("2027-01-03T00:00:00Z"))).toEqual({
      month: "2026-12",
      from: "2026-12-01",
      to: "2027-01-01",
      hasEnded: true,
    });
  });

  it("reads the whole month before on the first of a month", () => {
    expect(monthWindow(null, new Date("2026-12-01T00:30:00Z"))).toEqual(NOVEMBER);
  });

  it("reads the current month up to yesterday", () => {
    expect(monthWindow("2026-12", new Date("2026-12-08T12:00:00Z"))).toEqual({
      month: "2026-12",
      from: "2026-12-01",
      to: "2026-12-08",
      hasEnded: false,
    });
  });

  it("refuses a month with no complete day", () => {
    expect(() => monthWindow("2026-12", new Date("2026-12-01T09:00:00Z"))).toThrow(
      "no complete day yet",
    );
    expect(() => monthWindow("2027-02", new Date("2026-12-08T12:00:00Z"))).toThrow(
      "has not started",
    );
  });
});

describe("accountBills", () => {
  it("splits each account into usage, tax and the rest, largest first", () => {
    expect(accountBills(CHARGES)).toEqual([
      { id: "222", name: "Payer", usage: 6475, tax: 1360, other: -2.5, total: 7832.5 },
      { id: "111", name: "Prod", usage: 2132.4, tax: 447.8, other: 0, total: 2580.2 },
    ]);
  });

  it("rounds half a cent away from zero, for a charge and for a credit", () => {
    const [bill] = accountBills([
      { accountId: "111", accountName: "Prod", recordType: "Usage", usd: 1.005 },
      { accountId: "111", accountName: "Prod", recordType: "Credit", usd: -0.005 },
    ]);

    expect(bill).toMatchObject({ usage: 1.01, other: -0.01, total: 1 });
  });

  it("reads a fully credited account as nothing, and the bill still totals", async () => {
    const credited: AccountCharge[] = [
      { accountId: "111", accountName: "Prod", recordType: "Usage", usd: 1.13 },
      { accountId: "111", accountName: "Prod", recordType: "Tax", usd: 0.23 },
      { accountId: "111", accountName: "Prod", recordType: "Credit", usd: -1.36 },
      { accountId: "222", accountName: "Payer", recordType: "Usage", usd: 12 },
      { accountId: "222", accountName: "Payer", recordType: "Refund", usd: -0.00000001 },
    ];
    const charges = vi
      .fn<BillReader["charges"]>()
      .mockResolvedValue({ charges: credited, isEstimated: false });

    const bill = await readBill(NOVEMBER, sources({ bill: { charges } }));

    expect(bill.aws?.accounts).toEqual([
      { id: "222", name: "Payer", usage: 12, tax: 0, other: 0, total: 12 },
      { id: "111", name: "Prod", usage: 1.13, tax: 0.23, other: -1.36, total: 0 },
    ]);
    expect(bill.aws?.total).toBe(12);
    expect(summaryOf(bill, "out.json")).not.toContain("NaN");
  });

  it("keeps the half cent when a credit and a refund are added", () => {
    const [bill] = accountBills([
      { accountId: "111", accountName: "Prod", recordType: "Credit", usd: -1.13 },
      { accountId: "111", accountName: "Prod", recordType: "Refund", usd: -0.005 },
    ]);

    expect(bill).toMatchObject({ other: -1.14, total: -1.14 });
  });

  it("rounds once, on all ten decimals Cost Explorer gives", () => {
    const [bill] = accountBills([
      { accountId: "111", accountName: "Prod", recordType: "Usage", usd: 1.0049999 },
      { accountId: "111", accountName: "Prod", recordType: "Credit", usd: -1.1300005 },
      { accountId: "111", accountName: "Prod", recordType: "Refund", usd: -0.0049995 },
    ]);

    expect(bill).toMatchObject({ usage: 1, other: -1.14 });
  });

  it("totals the rounded columns, so a printed row adds up", () => {
    const [bill] = accountBills([
      { accountId: "111", accountName: "Prod", recordType: "Usage", usd: 10.004 },
      { accountId: "111", accountName: "Prod", recordType: "Tax", usd: 2.004 },
      { accountId: "111", accountName: "Prod", recordType: "Credit", usd: 0.004 },
    ]);

    expect(bill).toMatchObject({ usage: 10, tax: 2, other: 0, total: 12 });
  });
});

describe("BILLING_STATEMENT", () => {
  it("prices the usage of the days it is given", () => {
    expect(BILLING_STATEMENT).toContain("u.usage_date >= :from AND u.usage_date < :to");
    expect(BILLING_STATEMENT).toContain("p.pricing.effective_list.default");
  });

  it("groups by the id of what was billed and keeps usage that has no price", () => {
    expect(BILLING_STATEMENT).toContain(
      "GROUP BY priced.workspace_id, workspaces.workspace_name, priced.product, priced.kind, priced.component_id",
    );
    expect(BILLING_STATEMENT).toContain("LEFT JOIN system.billing.list_prices p");
    expect(BILLING_STATEMENT).toContain("count_if(priced.is_unpriced) AS unpriced_records");
  });

  it("rounds each line, each workspace and the whole from the unrounded sums", () => {
    expect(BILLING_STATEMENT).toContain("round(sum(priced.usd), 2) AS usd");
    expect(BILLING_STATEMENT).toContain(
      "round(sum(sum(priced.usd)) OVER (PARTITION BY priced.workspace_id), 2) AS workspace_usd",
    );
    expect(BILLING_STATEMENT).toContain("round(sum(sum(priced.usd)) OVER (), 2) AS total_usd");
  });
});

describe("workspaceBills", () => {
  it("names a pipeline when a profile could, and by its id otherwise", () => {
    const [prod] = workspaceBills(BILLING_ROWS, METRICS_PIPELINE);

    expect(prod.components).toEqual([
      { product: "SQL", name: "Backend API", usd: 1147 },
      { product: "DLT", name: "Metrics pipeline", usd: 1079.84 },
      { product: "DLT", name: "pipeline bbbbbbbb", usd: 692.41 },
    ]);
    expect(prod.total).toBe(2919.25);
  });

  it("leaves out a workspace that was billed nothing", () => {
    const names = workspaceBills(BILLING_ROWS, new Map()).map((workspace) => workspace.name);

    expect(names).toEqual(["prod-workspace", "dev-workspace"]);
  });

  it("keeps usage billed to no workspace, and reads a missing amount as nothing", () => {
    const bills = workspaceBills(
      [
        [null, null, "DEFAULT_STORAGE", null, null, null, "12.50", "0", "12.50", "12.50"],
        [null, null, "NETWORKING", null, null, null, null, null, "12.50", "12.50"],
      ],
      new Map(),
    );

    expect(bills).toEqual([
      {
        id: "",
        name: "no workspace",
        total: 12.5,
        unpricedRecords: 0,
        components: [
          { product: "DEFAULT_STORAGE", name: "", usd: 12.5 },
          { product: "NETWORKING", name: "", usd: 0 },
        ],
      },
    ]);
  });

  it("keeps two jobs of one name apart, and names by its id what has no name", () => {
    const [workspace] = workspaceBills(
      [
        ["10", "prod-workspace", "JOBS", "job", "701", "Export", "50.00", "0", "185.00", "185.00"],
        ["10", "prod-workspace", "JOBS", "job", "702", "Export", "25.00", "0", "185.00", "185.00"],
        [
          "10",
          "prod-workspace",
          "SQL",
          "warehouse",
          "wh-far",
          null,
          "70.00",
          "0",
          "185.00",
          "185.00",
        ],
        [
          "10",
          "prod-workspace",
          "SQL",
          "warehouse",
          "wh-farther",
          null,
          "40.00",
          "0",
          "185.00",
          "185.00",
        ],
      ],
      new Map(),
    );

    expect(workspace.components).toEqual([
      { product: "JOBS", name: "Export", usd: 50 },
      { product: "JOBS", name: "Export", usd: 25 },
      { product: "SQL", name: "warehouse wh-far", usd: 70 },
      { product: "SQL", name: "warehouse wh-farther", usd: 40 },
    ]);
  });

  it("keeps a workspace with a net credit, so the total is what was billed", () => {
    const bills = workspaceBills(
      [
        [
          "10",
          "prod-workspace",
          "SQL",
          "warehouse",
          "wh-1",
          "Backend API",
          "20.00",
          "0",
          "20.00",
          "17.00",
        ],
        [
          "20",
          "dev-workspace",
          "SQL",
          "warehouse",
          "wh-2",
          "Backend API",
          "-3.00",
          "0",
          "-3.00",
          "17.00",
        ],
      ],
      new Map(),
    );

    expect(bills.map((bill) => [bill.name, bill.total])).toEqual([
      ["prod-workspace", 20],
      ["dev-workspace", -3],
    ]);
  });

  it("takes a workspace's total from the statement, where many lines of under a cent still add up", () => {
    const runs = Array.from({ length: 1000 }, (_, run) => [
      "40",
      "sandbox-workspace",
      "JOBS",
      "job",
      String(run),
      "Export",
      "0.00",
      "0",
      "4.00",
      "4.00",
    ]);

    const [workspace] = workspaceBills(runs, new Map());

    expect(workspace.total).toBe(4);
    expect(workspace.components[0].usd).toBe(0);
  });

  it("keeps a workspace whose half cent of credit the statement rounded away from zero", () => {
    const bills = workspaceBills(
      [
        [
          "10",
          "prod-workspace",
          "SQL",
          "warehouse",
          "wh-1",
          "Backend API",
          "1.01",
          "0",
          "1.01",
          "1.00",
        ],
        [
          "20",
          "dev-workspace",
          "SQL",
          "warehouse",
          "wh-2",
          "Backend API",
          "-0.01",
          "0",
          "-0.01",
          "1.00",
        ],
      ],
      new Map(),
    );

    expect(bills.map((bill) => [bill.name, bill.total])).toEqual([
      ["prod-workspace", 1.01],
      ["dev-workspace", -0.01],
    ]);
  });

  it("counts the usage records that have no list price", () => {
    const bills = workspaceBills(
      [
        [
          "10",
          "prod-workspace",
          "SQL",
          "warehouse",
          "wh-1",
          "Backend API",
          "20.00",
          "0",
          "20.00",
          "20.00",
        ],
        ["10", "prod-workspace", "NEW_PRODUCT", null, null, null, null, "4", "20.00", "20.00"],
        ["20", "dev-workspace", "NEW_PRODUCT", null, null, null, null, "2", null, "20.00"],
      ],
      new Map(),
    );

    expect(bills.map((bill) => [bill.name, bill.total, bill.unpricedRecords])).toEqual([
      ["prod-workspace", 20, 4],
      ["dev-workspace", 0, 2],
    ]);
  });
});

describe("pipelineNames", () => {
  it("asks the profile's workspace and keeps what has an id and a name", async () => {
    const cli = vi
      .fn<(args: string[]) => Promise<string>>()
      .mockResolvedValue(JSON.stringify([{ pipeline_id: "a", name: "Centrum" }, { name: "x" }]));

    const names = await pipelineNames("prod", cli);

    expect([...names]).toEqual([["a", "Centrum"]]);
    expect(cli).toHaveBeenCalledWith([
      "pipelines",
      "list-pipelines",
      "-p",
      "prod",
      "--output",
      "json",
    ]);
  });
});

describe("readBill", () => {
  it("reads both bills for the window's days", async () => {
    const given = sources();

    const bill = await readBill(NOVEMBER, given);

    expect(bill.aws).toMatchObject({ total: 10412.7, isEstimated: false });
    expect(bill.databricks?.total).toBe(3095.39);
    expect(bill.unavailable).toEqual([]);
    expect(given.bill.charges).toHaveBeenCalledWith("2026-11-01", "2026-12-01");
    expect(given.warehouse.rows).toHaveBeenCalledWith(BILLING_STATEMENT, [
      { name: "from", value: "2026-11-01", type: "DATE" },
      { name: "to", value: "2026-12-01", type: "DATE" },
    ]);
  });

  it("takes the Databricks total from the statement, with the workspaces too small to list", async () => {
    const rows = [
      ["10", "a-workspace", "SQL", null, null, null, "0.00", "0", "0.00", "0.01"],
      ["20", "b-workspace", "SQL", null, null, null, "0.00", "0", "0.00", "0.01"],
    ];
    const tiny = sources({
      warehouse: { rows: vi.fn<Warehouse["rows"]>().mockResolvedValue(rows) },
    });

    const bill = await readBill(NOVEMBER, tiny);

    expect(bill.databricks).toEqual({ workspaces: [], total: 0.01, unpricedRecords: 0 });
  });

  it("gives the reason for a bill it could not read, and still reads the other", async () => {
    const expired = vi
      .fn<BillReader["charges"]>()
      .mockRejectedValue(new Error("Token is expired."));

    const bill = await readBill(NOVEMBER, sources({ bill: { charges: expired } }));

    expect(bill.aws).toBeNull();
    expect(bill.databricks?.workspaces).toHaveLength(2);
    expect(bill.unavailable).toEqual([
      {
        source: "AWS",
        reason:
          "Token is expired. If its session has expired: aws sso login --profile openjii-mgmt",
      },
    ]);
  });

  it("keeps the Databricks bill when one workspace cannot name its pipelines", async () => {
    const pipelines = vi
      .fn<BillSources["pipelines"]>()
      .mockResolvedValueOnce(METRICS_PIPELINE)
      .mockRejectedValueOnce(new Error("cannot configure default credentials"));

    const bill = await readBill(
      NOVEMBER,
      sources({ pipelines, pipelineProfiles: ["dev", "prod"] }),
    );

    expect(bill.databricks?.total).toBe(3095.39);
    expect(bill.databricks?.workspaces[0].components.map((component) => component.name)).toEqual([
      "Backend API",
      "Metrics pipeline",
      "pipeline bbbbbbbb",
    ]);
    expect(pipelines).toHaveBeenNthCalledWith(1, "dev");
    expect(pipelines).toHaveBeenNthCalledWith(2, "prod");
    expect(bill.unavailable).toEqual([
      {
        source: "Pipeline names from prod",
        reason:
          "cannot configure default credentials. If its session has expired: databricks auth login -p prod",
      },
    ]);
  });
});

describe("summaryOf", () => {
  it("prints each account and workspace with its total, and where the file went", async () => {
    const summary = summaryOf(await readBill(NOVEMBER, sources()), "/tmp/2026-11.json");

    expect(summary).toContain("2026-11, the whole month, in US dollars");
    expect(summary).toMatch(/Payer\s+6,475\.00\s+1,360\.00\s+-2\.50\s+7,832\.50/);
    expect(summary).toMatch(/prod-workspace\s+2,919\.25/);
    expect(summary).toMatch(/DLT {2}Metrics pipeline\s+1,079\.84/);
    expect(summary).toContain("that account's AWS figures already hold it");
    expect(summary).not.toContain("estimated");
    expect(summary).toContain("wrote /tmp/2026-11.json");
  });

  it("ends every figure of both bills in its column", async () => {
    const lines = summaryOf(await readBill(NOVEMBER, sources()), "out.json").split("\n");
    const lineWith = (text: string) => lines.find((line) => line.includes(text)) ?? "";

    const header = lineWith("AWS by account");
    const account = lineWith("Payer");

    expect(header.indexOf("usage") + "usage".length).toBe(account.indexOf("6,475.00") + 8);
    expect(header.indexOf("tax") + "tax".length).toBe(account.indexOf("1,360.00") + 8);
    expect(header).toHaveLength(account.length);
    expect(lineWith("prod-workspace")).toHaveLength(account.length);
    expect(lineWith("Metrics pipeline")).toHaveLength(account.length);
  });

  it("says when AWS still marks the figures as estimated", async () => {
    const estimated = vi
      .fn<BillReader["charges"]>()
      .mockResolvedValue({ charges: CHARGES, isEstimated: true });

    const summary = summaryOf(
      await readBill(NOVEMBER, sources({ bill: { charges: estimated } })),
      "out.json",
    );

    expect(summary).toContain("AWS marks these figures as estimated, so they can still change.");
  });

  it("shows a credit of a dollar or more, and a total that takes it off", async () => {
    const rows = [
      [
        "10",
        "prod-workspace",
        "SQL",
        "warehouse",
        "wh-1",
        "Backend API",
        "20.00",
        "0",
        "20.00",
        "17.00",
      ],
      [
        "20",
        "dev-workspace",
        "SQL",
        "warehouse",
        "wh-2",
        "Refunded warehouse",
        "-3.00",
        "0",
        "-3.00",
        "17.00",
      ],
    ];
    const credited = sources({
      warehouse: { rows: vi.fn<Warehouse["rows"]>().mockResolvedValue(rows) },
    });

    const summary = summaryOf(await readBill(NOVEMBER, credited), "out.json");

    expect(summary).toMatch(/SQL {2}Refunded warehouse\s+-3\.00/);
    expect(summary).toMatch(/ {2}total\s+17\.00/);
  });

  it("says how many usage records had no list price", async () => {
    const rows = [
      ...BILLING_ROWS,
      ["10", "prod-workspace", "NEW_PRODUCT", null, null, null, null, "4", "2919.25", "3095.39"],
    ];
    const unpriced = sources({
      warehouse: { rows: vi.fn<Warehouse["rows"]>().mockResolvedValue(rows) },
    });

    const summary = summaryOf(await readBill(NOVEMBER, unpriced), "out.json");

    expect(summary).toContain("Usage records with no list price, in no figure above: 4");
    expect(summaryOf(await readBill(NOVEMBER, sources()), "out.json")).not.toContain(
      "no list price",
    );
  });

  it("gives the number of accounts AWS answered for and claims nothing about the bill's scope", async () => {
    const oneAccount = vi
      .fn<BillReader["charges"]>()
      .mockResolvedValue({ charges: CHARGES.slice(0, 2), isEstimated: false });
    const noAccount = vi
      .fn<BillReader["charges"]>()
      .mockResolvedValue({ charges: [], isEstimated: false });

    const summaryWith = async (charges: BillReader["charges"]) =>
      summaryOf(await readBill(NOVEMBER, sources({ bill: { charges } })), "out.json");

    expect(await summaryWith(oneAccount)).toContain("AWS answered for 1 account.");
    expect(await summaryWith(noAccount)).toContain("AWS answered for no account.");
    expect(summaryOf(await readBill(NOVEMBER, sources()), "out.json")).toContain(
      "AWS answered for 2 accounts.",
    );
    expect(await summaryWith(oneAccount)).not.toContain("organization");
  });

  it("leaves out lines under a dollar and says what could not be read", async () => {
    const failing = vi.fn<Warehouse["rows"]>().mockRejectedValue(new Error("no session"));
    const partial = await readBill(
      { ...NOVEMBER, to: "2026-11-08", hasEnded: false },
      sources({ warehouse: { rows: failing } }),
    );

    const summary = summaryOf(partial, "out.json");

    expect(summary).toContain("2026-11-01 to the day before 2026-11-08");
    expect(summary).toContain(
      "Databricks could not be read: no session. If its session has expired: databricks auth login -p dev",
    );
    expect(summary).not.toContain("already hold it");
    expect(summaryOf(await readBill(NOVEMBER, sources()), "out.json")).not.toContain(
      "PREDICTIVE_OPTIMIZATION",
    );
  });
});
