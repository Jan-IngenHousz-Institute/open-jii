import { mkdir, writeFile } from "node:fs/promises";
import { dirname } from "node:path";

import { optionAfter } from "../lib/args.ts";
import { createBillReader } from "../lib/aws.ts";
import type { AccountCharge, BillReader } from "../lib/aws.ts";
import { pathFromRoot, repositoryRoot } from "../lib/config.ts";
import { createWarehouse, databricksCli } from "../lib/databricks.ts";
import type { DatabricksCli, Warehouse } from "../lib/databricks.ts";

export interface CostArgs {
  month: string | null;
  warehouse: string;
  awsProfile: string;
  databricksProfile: string;
  /** The profiles whose workspaces can name their pipelines. */
  pipelineProfiles: string[];
  output: string | null;
}

const USAGE =
  "Usage: cost:read --warehouse <id> [--month <YYYY-MM>] [--aws-profile <name>] " +
  "[--databricks-profile <name>] [--pipeline-profiles <name,name>] [--output <file>]";

const FLAGS = new Set([
  "--warehouse",
  "--month",
  "--aws-profile",
  "--databricks-profile",
  "--pipeline-profiles",
  "--output",
]);

// A misspelt --month would otherwise read the default month without saying so.
function rejectUnknownArguments(args: string[]): void {
  let expectsValue = false;
  for (const arg of args) {
    if (expectsValue) {
      expectsValue = false;
    } else if (FLAGS.has(arg)) {
      expectsValue = true;
    } else {
      throw new Error(`Unknown argument ${arg}. ${USAGE}`);
    }
  }
}

export function parseArgs(given: string[]): CostArgs {
  // The root alias passes a `--` through ahead of the arguments.
  const args = given[0] === "--" ? given.slice(1) : given;
  rejectUnknownArguments(args);

  const warehouse = optionAfter(args, "--warehouse");
  if (warehouse === null) {
    throw new Error(`--warehouse is required. ${USAGE}`);
  }

  const month = optionAfter(args, "--month");
  if (month !== null && !/^\d{4}-(0[1-9]|1[0-2])$/.test(month)) {
    throw new Error("--month is a year and a month, as in 2026-11");
  }

  // The billing tables cover the whole Databricks account from any workspace.
  const databricksProfile = optionAfter(args, "--databricks-profile") ?? "dev";

  return {
    month,
    warehouse,
    // The management account pays for every account, so only it sees the whole bill.
    awsProfile: optionAfter(args, "--aws-profile") ?? "openjii-mgmt",
    databricksProfile,
    pipelineProfiles: optionAfter(args, "--pipeline-profiles")?.split(",") ?? [databricksProfile],
    output: optionAfter(args, "--output"),
  };
}

export interface MonthWindow {
  month: string;
  from: string;
  /** The first day not read. */
  to: string;
  /** Whether the month has ended. Its figures can still change for some days after. */
  hasEnded: boolean;
}

function firstDay(year: number, monthIndex: number): string {
  return new Date(Date.UTC(year, monthIndex, 1)).toISOString().slice(0, 10);
}

/** The days of a month to read: all of a past month, the current one up to yesterday, or by default the month before this one. */
export function monthWindow(month: string | null, now: Date): MonthWindow {
  const today = now.toISOString().slice(0, 10);
  const chosen = month ?? firstDay(now.getUTCFullYear(), now.getUTCMonth() - 1).slice(0, 7);
  const year = Number(chosen.slice(0, 4));
  const monthIndex = Number(chosen.slice(5, 7)) - 1;
  const from = firstDay(year, monthIndex);
  const nextMonth = firstDay(year, monthIndex + 1);

  if (from > today) {
    throw new Error(`${chosen} has not started`);
  }
  if (from === today) {
    throw new Error(`${chosen} has no complete day yet`);
  }

  const hasEnded = nextMonth <= today;
  return { month: chosen, from, to: hasEnded ? nextMonth : today, hasEnded };
}

export interface AccountBill {
  id: string;
  name: string;
  usage: number;
  tax: number;
  /** Credits, refunds, discounts and fees. */
  other: number;
  total: number;
}

function cents(usd: number): number {
  return Math.round(usd * 100) / 100;
}

export function accountBills(charges: AccountCharge[]): AccountBill[] {
  const bills = new Map<string, AccountBill>();
  for (const charge of charges) {
    const bill = bills.get(charge.accountId) ?? {
      id: charge.accountId,
      name: charge.accountName,
      usage: 0,
      tax: 0,
      other: 0,
      total: 0,
    };

    if (charge.recordType === "Usage") {
      bill.usage += charge.usd;
    } else if (charge.recordType === "Tax") {
      bill.tax += charge.usd;
    } else {
      bill.other += charge.usd;
    }
    bills.set(charge.accountId, bill);
  }

  return [...bills.values()]
    .map((bill) => {
      const usage = cents(bill.usage);
      const tax = cents(bill.tax);
      const other = cents(bill.other);
      // From the rounded parts, so a printed row adds up.
      return { ...bill, usage, tax, other, total: cents(usage + tax + other) };
    })
    .sort((a, b) => b.total - a.total);
}

/** A month of Databricks usage at list price, priced as the heartbeat prices it (apps/data/src/lib/openjii/openjii/heartbeat/costs.py). */
export const BILLING_STATEMENT = `
  WITH priced AS (
    SELECT u.workspace_id,
           u.billing_origin_product AS product,
           u.usage_metadata.dlt_pipeline_id AS pipeline_id,
           u.usage_metadata.warehouse_id AS warehouse_id,
           u.usage_metadata.job_name AS job_name,
           u.usage_quantity * p.pricing.effective_list.default AS usd
    FROM system.billing.usage u
    JOIN system.billing.list_prices p
      ON p.sku_name = u.sku_name AND p.cloud = u.cloud AND p.usage_unit = u.usage_unit
     AND u.usage_end_time >= p.price_start_time
     AND (p.price_end_time IS NULL OR u.usage_end_time < p.price_end_time)
    WHERE u.usage_date >= :from AND u.usage_date < :to
  ),
  warehouses AS (
    SELECT warehouse_id, max_by(warehouse_name, change_time) AS name
    FROM system.compute.warehouses
    GROUP BY warehouse_id
  )
  SELECT priced.workspace_id,
         workspaces.workspace_name,
         priced.product,
         priced.pipeline_id,
         coalesce(warehouses.name, priced.job_name) AS name,
         round(sum(priced.usd), 2) AS usd
  FROM priced
  LEFT JOIN system.access.workspaces_latest workspaces ON workspaces.workspace_id = priced.workspace_id
  LEFT JOIN warehouses ON warehouses.warehouse_id = priced.warehouse_id
  GROUP BY ALL
  ORDER BY usd DESC
`;

export interface BilledComponent {
  product: string;
  /** The pipeline, warehouse or job, or empty when Databricks bills the product as a whole. */
  name: string;
  usd: number;
}

export interface WorkspaceBill {
  id: string;
  name: string;
  total: number;
  components: BilledComponent[];
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** The pipelines a profile's workspace lists, by id. The billing tables hold only the id. */
export async function pipelineNames(
  profile: string,
  cli: DatabricksCli,
): Promise<Map<string, string>> {
  const listed: unknown = JSON.parse(
    await cli(["pipelines", "list-pipelines", "-p", profile, "--output", "json"]),
  );
  const pipelines: unknown[] = Array.isArray(listed) ? listed : [];

  const names = new Map<string, string>();
  for (const pipeline of pipelines) {
    if (
      isRecord(pipeline) &&
      typeof pipeline.pipeline_id === "string" &&
      typeof pipeline.name === "string"
    ) {
      names.set(pipeline.pipeline_id, pipeline.name);
    }
  }
  return names;
}

export function workspaceBills(
  rows: (string | null)[][],
  pipelines: Map<string, string>,
): WorkspaceBill[] {
  const bills = new Map<string, WorkspaceBill>();
  for (const [workspaceId, workspaceName, product, pipelineId, name, usd] of rows) {
    const id = workspaceId ?? "";
    const bill = bills.get(id) ?? {
      id,
      name: workspaceName ?? (id === "" ? "no workspace" : id),
      total: 0,
      components: [],
    };

    const component = pipelineId
      ? (pipelines.get(pipelineId) ?? `pipeline ${pipelineId.slice(0, 8)}`)
      : (name ?? "");
    const amount = Number(usd ?? 0);
    bill.components.push({ product: product ?? "", name: component, usd: amount });
    bill.total += amount;
    bills.set(id, bill);
  }

  return [...bills.values()]
    .map((bill) => ({ ...bill, total: cents(bill.total) }))
    .filter((bill) => bill.total > 0)
    .sort((a, b) => b.total - a.total);
}

export interface Bill {
  month: string;
  from: string;
  to: string;
  hasEnded: boolean;
  /** `isEstimated` is Cost Explorer's own word that the figures can still change. */
  aws: { accounts: AccountBill[]; total: number; isEstimated: boolean } | null;
  databricks: { workspaces: WorkspaceBill[]; total: number } | null;
  /** What could not be read, and why. */
  unavailable: { source: string; reason: string }[];
}

export interface BillSources {
  bill: BillReader;
  warehouse: Warehouse;
  pipelines: (profile: string) => Promise<Map<string, string>>;
  awsProfile: string;
  databricksProfile: string;
  pipelineProfiles: string[];
}

function reasonOf(error: unknown): string {
  const message = error instanceof Error ? error.message : String(error);
  return message.replace(/\.+$/, "");
}

function databricksReason(error: unknown, profile: string): string {
  return `${reasonOf(error)}. If its session has expired: databricks auth login -p ${profile}`;
}

/**
 * Reads both bills. One that cannot be read is named with its reason and the other still is, and a
 * workspace whose pipelines cannot be listed keeps their ids.
 */
export async function readBill(window: MonthWindow, sources: BillSources): Promise<Bill> {
  const bill: Bill = { ...window, aws: null, databricks: null, unavailable: [] };

  try {
    const { charges, isEstimated } = await sources.bill.charges(window.from, window.to);
    const accounts = accountBills(charges);
    bill.aws = {
      accounts,
      total: cents(accounts.reduce((sum, account) => sum + account.total, 0)),
      isEstimated,
    };
  } catch (error) {
    bill.unavailable.push({
      source: "AWS",
      reason: `${reasonOf(error)}. If its session has expired: aws sso login --profile ${sources.awsProfile}`,
    });
  }

  let rows: (string | null)[][];
  try {
    rows = await sources.warehouse.rows(BILLING_STATEMENT, [
      { name: "from", value: window.from, type: "DATE" },
      { name: "to", value: window.to, type: "DATE" },
    ]);
  } catch (error) {
    bill.unavailable.push({
      source: "Databricks",
      reason: databricksReason(error, sources.databricksProfile),
    });
    return bill;
  }

  const pipelines = new Map<string, string>();
  for (const profile of sources.pipelineProfiles) {
    try {
      for (const [id, name] of await sources.pipelines(profile)) {
        pipelines.set(id, name);
      }
    } catch (error) {
      bill.unavailable.push({
        source: `Pipeline names from ${profile}`,
        reason: databricksReason(error, profile),
      });
    }
  }

  const workspaces = workspaceBills(rows, pipelines);
  bill.databricks = {
    workspaces,
    total: cents(workspaces.reduce((sum, workspace) => sum + workspace.total, 0)),
  };
  return bill;
}

const money = new Intl.NumberFormat("en-US", {
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
});

const NAME_WIDTH = 30;
const AMOUNT_WIDTH = 12;

function usd(amount: number): string {
  return money.format(amount).padStart(AMOUNT_WIDTH);
}

function accountLine(account: AccountBill): string {
  const name = `  ${account.name}`.padEnd(NAME_WIDTH);
  return `${name}${usd(account.usage)}${usd(account.tax)}${usd(account.other)}${usd(account.total)}\n`;
}

// A line as wide as an account's, so the totals of both bills end in one column.
function wideLine(label: string, amount: number): string {
  return `${label.padEnd(NAME_WIDTH + 3 * AMOUNT_WIDTH)}${usd(amount)}\n`;
}

function componentLine(component: BilledComponent): string {
  const label =
    component.name === "" ? component.product : `${component.product}  ${component.name}`;
  return wideLine(`      ${label}`, component.usd);
}

// A line under this is noise next to a workspace's total.
const SMALLEST_COMPONENT_USD = 1;

function workspaceLines(workspace: WorkspaceBill): string {
  const components = workspace.components
    .filter((component) => component.usd >= SMALLEST_COMPONENT_USD)
    .map(componentLine)
    .join("");
  return `${wideLine(`  ${workspace.name}`, workspace.total)}${components}`;
}

export function summaryOf(bill: Bill, output: string): string {
  const days = bill.hasEnded ? "the whole month" : `${bill.from} to the day before ${bill.to}`;
  let text = `${bill.month}, ${days}, in US dollars\n`;

  if (bill.aws !== null) {
    const columns = ["usage", "tax", "other", "total"].map((column) =>
      column.padStart(AMOUNT_WIDTH),
    );
    text += `\n${"AWS by account".padEnd(NAME_WIDTH)}${columns.join("")}\n`;
    text += bill.aws.accounts.map(accountLine).join("");
    text += wideLine("  total", bill.aws.total);
    if (bill.aws.isEstimated) {
      text += "AWS marks these figures as estimated, so they can still change.\n";
    }
  }

  if (bill.databricks !== null) {
    text += "\nDatabricks at list price, by workspace\n";
    text += bill.databricks.workspaces.map(workspaceLines).join("");
    text += wideLine("  total", bill.databricks.total);
  }

  if (bill.aws !== null && bill.databricks !== null) {
    text += "\nDatabricks is bought through AWS Marketplace, so the AWS total already holds it.\n";
  }

  for (const missing of bill.unavailable) {
    text += `\n${missing.source} could not be read: ${missing.reason}\n`;
  }

  return `${text}\nwrote ${output}\n`;
}

async function run(args: string[]): Promise<number> {
  const parsed = parseArgs(args);
  const root = repositoryRoot();
  const window = monthWindow(parsed.month, new Date());
  const cli = databricksCli();

  const bill = await readBill(window, {
    bill: createBillReader(parsed.awsProfile),
    warehouse: createWarehouse(parsed.databricksProfile, parsed.warehouse, cli),
    pipelines: (profile) => pipelineNames(profile, cli),
    awsProfile: parsed.awsProfile,
    databricksProfile: parsed.databricksProfile,
    pipelineProfiles: parsed.pipelineProfiles,
  });

  const output = pathFromRoot(parsed.output ?? `.claude/cost/${window.month}.json`, root);
  await mkdir(dirname(output), { recursive: true });
  await writeFile(output, `${JSON.stringify(bill, null, 2)}\n`);
  process.stdout.write(summaryOf(bill, output));
  return bill.unavailable.length === 0 ? 0 : 1;
}

if (process.argv[1] && import.meta.url === new URL(`file://${process.argv[1]}`).href) {
  process.exitCode = await run(process.argv.slice(2));
}
