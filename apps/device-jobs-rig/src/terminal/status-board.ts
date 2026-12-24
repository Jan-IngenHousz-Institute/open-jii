import { styleText } from "node:util";

import type { JobExecution } from "../rig/job-execution.ts";
import type { JobRegistry } from "../rig/job-registry.ts";
import type { JobExecutionStatus } from "../rig/job.schema.ts";
import type { Job } from "../rig/job.ts";
import type { VirtualFleet } from "../virtual-ambyte/virtual-fleet.ts";

const COLOURS: Record<JobExecutionStatus, Parameters<typeof styleText>[0]> = {
  QUEUED: "gray",
  IN_PROGRESS: "cyan",
  SUCCEEDED: "green",
  FAILED: "red",
  TIMED_OUT: "red",
  REJECTED: "yellow",
  CANCELED: "yellow",
  REMOVED: "yellow",
};
const STATUS_WIDTH = "IN_PROGRESS".length;

interface UnitRow {
  readonly behaviour: string;
  activity: string;
  execution: JobExecution | undefined;
}

/** Prints a line for every change, and every unit at once when a job ends or on demand. */
export class StatusBoard {
  private readonly rows = new Map<string, UnitRow>();
  private readonly nameWidth: number;

  constructor(
    jobs: JobRegistry,
    fleet: VirtualFleet,
    private readonly print: (line: string) => void,
  ) {
    this.nameWidth = Math.max(...fleet.units.map(({ thingName }) => thingName.length));

    for (const unit of fleet.units) {
      const row: UnitRow = { behaviour: unit.behaviour, activity: "", execution: undefined };
      this.rows.set(unit.thingName, row);
      unit.on("activity", (activity) => {
        row.activity = activity;
        this.printLine(unit.thingName, styleText("dim", activity));
      });
    }
    jobs.on("execution", (execution) => this.showExecution(execution));
    jobs.on("job", (job) => this.showJob(job));
  }

  /** Every unit with the job it was last offered. */
  printAll(): void {
    this.print("");
    for (const [thingName, { behaviour, activity, execution }] of this.rows) {
      const state =
        execution === undefined
          ? `${"no job".padEnd(STATUS_WIDTH)}  ${activity}`
          : `${StatusBoard.describe(execution)}  ${styleText("dim", execution.job.id)}`;
      this.print(`${thingName.padEnd(this.nameWidth)}  ${behaviour.padEnd(23)}  ${state}`);
    }
    this.print("");
  }

  private showExecution(execution: JobExecution): void {
    const row = this.rows.get(execution.thingName);
    if (row !== undefined) {
      row.execution = execution;
    }
    this.printLine(
      execution.thingName,
      `${StatusBoard.describe(execution)}  ${styleText("dim", StatusBoard.tally(execution.job))}`,
    );
  }

  private showJob(job: Job): void {
    const ending = job.isAborted ? "CANCELED by its abort rule" : job.status;
    this.print(`\n${styleText("bold", `Job ${job.id} is ${ending}`)}: ${StatusBoard.tally(job)}`);
    this.printAll();
  }

  private printLine(thingName: string, text: string): void {
    const time = new Date().toTimeString().slice(0, 8);
    this.print(`${time}  ${thingName.padEnd(this.nameWidth)}  ${text}`);
  }

  private static describe({ status, statusDetails }: JobExecution): string {
    const { reason, runningVersion } = statusDetails;
    const details = [reason, runningVersion && `running ${runningVersion}`].filter(Boolean);

    return `${styleText(COLOURS[status], status.padEnd(STATUS_WIDTH))}  ${details.join(", ")}`;
  }

  private static tally(job: Job): string {
    const statuses = Map.groupBy(job.all, ({ status }) => status);
    return [...statuses]
      .map(([status, executions]) => `${executions.length} ${status.toLowerCase()}`)
      .join(", ");
  }
}
