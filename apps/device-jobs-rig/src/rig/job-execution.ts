import type { JobExecutionStatus } from "./job.schema.ts";
import type { Job } from "./job.ts";

const epochSeconds = (milliseconds: number) => Math.floor(milliseconds / 1000);

/** What a device reads about its own execution. */
export type JobExecutionState = Pick<JobExecution, "status" | "statusDetails" | "versionNumber">;

/** One job on one thing, from the moment the job is offered to it. */
export class JobExecution {
  readonly executionNumber = 1;
  readonly queuedAt = Date.now();
  readonly thingName: string;

  status: JobExecutionStatus = "QUEUED";
  statusDetails: Partial<Record<string, string>> = {};
  versionNumber = 1;
  forceCanceled = false;
  startedAt: number | undefined;
  lastUpdatedAt = this.queuedAt;

  constructor(
    readonly job: Job,
    readonly thingArn: string,
  ) {
    this.thingName = JobExecution.thingNameOf(thingArn);
  }

  static thingNameOf(thingArn: string): string {
    const marker = ":thing/";
    return thingArn.slice(thingArn.indexOf(marker) + marker.length);
  }

  get isPending(): boolean {
    return this.status === "QUEUED" || this.status === "IN_PROGRESS";
  }

  get state(): JobExecutionState {
    const { status, statusDetails, versionNumber } = this;
    return { status, statusDetails, versionNumber };
  }

  become(status: JobExecutionStatus, statusDetails?: Record<string, string>): void {
    this.status = status;
    this.statusDetails = statusDetails ?? this.statusDetails;
    this.versionNumber += 1;
    this.lastUpdatedAt = Date.now();

    const isStart = status === "IN_PROGRESS" || status === "SUCCEEDED" || status === "FAILED";
    if (isStart) {
      this.startedAt ??= this.lastUpdatedAt;
    }
  }

  /** The shape ListJobExecutionsForJob answers. */
  summarize() {
    return {
      status: this.status,
      executionNumber: this.executionNumber,
      ...this.times(),
      retryAttempt: 0,
    };
  }

  /** The shape DescribeJobExecution answers. */
  describe() {
    const timeoutAt = this.job.timeoutAt(this);

    return {
      jobId: this.job.id,
      status: this.status,
      forceCanceled: this.forceCanceled,
      statusDetails: { detailsMap: this.statusDetails },
      thingArn: this.thingArn,
      executionNumber: this.executionNumber,
      versionNumber: this.versionNumber,
      ...this.times(),
      ...(timeoutAt === undefined
        ? {}
        : { approximateSecondsBeforeTimedOut: epochSeconds(timeoutAt - Date.now()) }),
    };
  }

  /** What a device reads about a job beside its document and its status. */
  toDeviceSummary() {
    return {
      jobId: this.job.id,
      executionNumber: this.executionNumber,
      versionNumber: this.versionNumber,
      ...this.times(),
    };
  }

  private times() {
    return {
      queuedAt: epochSeconds(this.queuedAt),
      lastUpdatedAt: epochSeconds(this.lastUpdatedAt),
      ...(this.startedAt === undefined ? {} : { startedAt: epochSeconds(this.startedAt) }),
    };
  }
}
