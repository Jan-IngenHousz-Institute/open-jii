import { AwsError } from "./aws-error.ts";
import { DeviceError } from "./device-error.ts";
import { JobExecution } from "./job-execution.ts";
import type {
  AbortCriteria,
  CancelJobExecutionRequest,
  CancelJobRequest,
  CreateJobRequest,
  JobExecutionStatus,
  UpdateJobExecutionRequest,
} from "./job.schema.ts";

export type JobStatus = "IN_PROGRESS" | "CANCELED" | "COMPLETED";

export interface JobListener {
  onExecution(execution: JobExecution): void;
  onJob(job: Job): void;
}

const FAILURES: Record<AbortCriteria["failureType"], readonly JobExecutionStatus[]> = {
  FAILED: ["FAILED"],
  REJECTED: ["REJECTED"],
  TIMED_OUT: ["TIMED_OUT"],
  ALL: ["FAILED", "REJECTED", "TIMED_OUT"],
};

/** A snapshot job: it offers itself to its targets at its own pace and ends when all of them did. */
export class Job {
  readonly arn: string;
  readonly createdAt = Date.now();

  status: JobStatus = "IN_PROGRESS";
  isAborted = false;

  private readonly executions = new Map<string, JobExecution>();
  private readonly timeouts = new Map<JobExecution, { at: number; timer: NodeJS.Timeout }>();
  private notOffered: string[];
  private offering: NodeJS.Timeout;
  private lastUpdatedAt = this.createdAt;
  private completedAt: number | undefined;
  private cancellation: CancelJobRequest | undefined;

  constructor(
    readonly request: CreateJobRequest,
    private readonly minuteMs: number,
    private readonly listener: JobListener,
  ) {
    const [firstTarget = ""] = request.targets;

    this.arn = `${firstTarget.slice(0, firstTarget.indexOf(":thing/"))}:job/${request.jobId}`;
    this.notOffered = [...new Set(request.targets)];
    this.offering = setTimeout(() => this.offer(), 0);
  }

  get id(): string {
    return this.request.jobId;
  }

  get all(): JobExecution[] {
    return [...this.executions.values()];
  }

  /** The execution of one thing. A target the job was not offered to yet has none. */
  find(thingName: string): JobExecution | undefined {
    return this.executions.get(thingName);
  }

  timeoutAt(execution: JobExecution): number | undefined {
    return this.timeouts.get(execution)?.at;
  }

  /** A device's own report. */
  update(execution: JobExecution, request: UpdateJobExecutionRequest): void {
    const { status, statusDetails, expectedVersion } = request;

    if (!execution.isPending) {
      throw new DeviceError(
        "InvalidStateTransition",
        `The execution is ${execution.status} and cannot become ${status}.`,
        execution.state,
      );
    }
    if (expectedVersion !== undefined && expectedVersion !== execution.versionNumber) {
      throw new DeviceError(
        "VersionMismatch",
        `The execution is at version ${execution.versionNumber}.`,
        execution.state,
      );
    }

    this.change(execution, status, statusDetails);
  }

  cancel(request: CancelJobRequest): void {
    if (this.status !== "IN_PROGRESS") {
      throw new AwsError("InvalidRequestException", `Job ${this.id} is already ${this.status}.`);
    }

    this.cancellation = request;
    this.end("CANCELED");
    this.cancelExecutions(request.force);
    this.listener.onJob(this);
  }

  cancelExecution(execution: JobExecution, request: CancelJobExecutionRequest): void {
    const { expectedVersion, force, statusDetails } = request;
    const isCancelable =
      execution.status === "QUEUED" || (execution.status === "IN_PROGRESS" && force);

    if (!isCancelable) {
      throw new AwsError(
        "InvalidStateTransitionException",
        `The execution is ${execution.status} and cannot be canceled.`,
      );
    }
    if (expectedVersion !== undefined && expectedVersion !== execution.versionNumber) {
      throw new AwsError(
        "VersionConflictException",
        `The execution is at version ${execution.versionNumber}.`,
      );
    }

    execution.forceCanceled = force;
    this.change(execution, "CANCELED", statusDetails);
  }

  /** The shape DescribeJob answers. */
  describe() {
    const { presignedUrlConfig, jobExecutionsRolloutConfig, abortConfig, timeoutConfig } =
      this.request;

    return {
      jobArn: this.arn,
      jobId: this.id,
      targetSelection: this.request.targetSelection,
      status: this.status,
      targets: this.request.targets,
      description: this.request.description,
      presignedUrlConfig,
      jobExecutionsRolloutConfig,
      abortConfig,
      timeoutConfig,
      forceCanceled: this.cancellation?.force,
      reasonCode: this.cancellation?.reasonCode,
      comment: this.cancellation?.comment,
      createdAt: this.createdAt / 1000,
      lastUpdatedAt: this.lastUpdatedAt / 1000,
      completedAt: this.completedAt === undefined ? undefined : this.completedAt / 1000,
      isConcurrent: this.notOffered.length > 0,
      jobProcessDetails: this.processDetails(),
    };
  }

  count(status: JobExecutionStatus): number {
    return this.all.filter((execution) => execution.status === status).length;
  }

  /** Drops every timer. The job is of no further use. */
  dispose(): void {
    clearTimeout(this.offering);
    for (const { timer } of this.timeouts.values()) {
      clearTimeout(timer);
    }
    this.timeouts.clear();
  }

  private offer(): void {
    const { maximumPerMinute = this.notOffered.length } =
      this.request.jobExecutionsRolloutConfig ?? {};
    const offered = this.notOffered.slice(0, maximumPerMinute);
    this.notOffered = this.notOffered.slice(maximumPerMinute);

    if (this.notOffered.length > 0) {
      this.offering = setTimeout(() => this.offer(), this.minuteMs);
    }

    const executions = offered.map((thingArn) => new JobExecution(this, thingArn));
    for (const execution of executions) {
      this.executions.set(execution.thingName, execution);
    }
    for (const execution of executions) {
      this.listener.onExecution(execution);
    }
  }

  private change(
    execution: JobExecution,
    status: JobExecutionStatus,
    statusDetails?: Record<string, string>,
  ): void {
    execution.become(status, statusDetails);
    this.lastUpdatedAt = execution.lastUpdatedAt;
    this.watchTimeout(execution);
    this.listener.onExecution(execution);
    this.settle();
  }

  /** The timer runs from the first IN_PROGRESS. A later report does not restart it. */
  private watchTimeout(execution: JobExecution): void {
    const minutes = this.request.timeoutConfig?.inProgressTimeoutInMinutes;
    const running = this.timeouts.get(execution);

    if (!execution.isPending) {
      clearTimeout(running?.timer);
      this.timeouts.delete(execution);
      return;
    }
    if (minutes === undefined || running !== undefined) {
      return;
    }

    const timeoutMs = minutes * this.minuteMs;
    this.timeouts.set(execution, {
      at: Date.now() + timeoutMs,
      timer: setTimeout(() => this.change(execution, "TIMED_OUT"), timeoutMs),
    });
  }

  private settle(): void {
    if (this.status !== "IN_PROGRESS") {
      return;
    }
    if (this.mustAbort()) {
      this.isAborted = true;
      this.end("CANCELED");
      this.cancelExecutions(false);
      this.listener.onJob(this);
      return;
    }

    const isEverybodyDone =
      this.notOffered.length === 0 && this.all.every((execution) => !execution.isPending);
    if (isEverybodyDone) {
      this.end("COMPLETED");
      this.listener.onJob(this);
    }
  }

  /** Counts every thing the job was offered to, which is how the API model words the minimum. */
  private mustAbort(): boolean {
    const offered = this.executions.size;

    return (this.request.abortConfig?.criteriaList ?? []).some((criteria) => {
      const failed = FAILURES[criteria.failureType].reduce(
        (sum, status) => sum + this.count(status),
        0,
      );

      return (
        failed > 0 &&
        offered >= criteria.minNumberOfExecutedThings &&
        (failed / offered) * 100 >= criteria.thresholdPercentage
      );
    });
  }

  private end(status: "CANCELED" | "COMPLETED"): void {
    clearTimeout(this.offering);
    this.notOffered = [];
    this.status = status;
    this.completedAt = Date.now();
    this.lastUpdatedAt = this.completedAt;
  }

  private cancelExecutions(force: boolean): void {
    const canceled = this.all.filter(
      ({ status }) => status === "QUEUED" || (status === "IN_PROGRESS" && force),
    );

    for (const execution of canceled) {
      execution.forceCanceled = force;
      this.change(execution, "CANCELED");
    }
  }

  private processDetails() {
    return {
      processingTargets: this.notOffered.length > 0 ? this.notOffered : undefined,
      numberOfQueuedThings: this.count("QUEUED"),
      numberOfInProgressThings: this.count("IN_PROGRESS"),
      numberOfSucceededThings: this.count("SUCCEEDED"),
      numberOfFailedThings: this.count("FAILED"),
      numberOfRejectedThings: this.count("REJECTED"),
      numberOfTimedOutThings: this.count("TIMED_OUT"),
      numberOfCanceledThings: this.count("CANCELED"),
      numberOfRemovedThings: this.count("REMOVED"),
    };
  }
}
