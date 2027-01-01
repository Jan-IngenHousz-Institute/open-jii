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

/** How long AWS takes over a job, which the rig can shorten. */
export interface JobPace {
  /** How long a minute lasts, for the pacing and the in-progress timeout. */
  readonly minuteMs: number;
  /** From the create to the first offer, and from that one to the rest of the first minute's. */
  readonly offerDelayMs: number;
  /** From the end of a canceled job to the end of its queued executions. */
  readonly cancelDelayMs: number;
}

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
  private lastOffered: string[] = [];
  private offers: NodeJS.Timeout[];
  private canceling: NodeJS.Timeout | undefined;
  private lastUpdatedAt = this.createdAt;
  private completedAt: number | undefined;
  private cancellation: CancelJobRequest | undefined;

  constructor(
    readonly request: CreateJobRequest,
    private readonly pace: JobPace,
    private readonly listener: JobListener,
  ) {
    const [firstTarget = ""] = request.targets;

    this.arn = `${firstTarget.slice(0, firstTarget.indexOf(":thing/"))}:job/${request.jobId}`;
    this.notOffered = [...new Set(request.targets)];
    this.offers = [setTimeout(() => this.startOffering(), pace.offerDelayMs)];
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

    this.stop(request);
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
      isConcurrent: this.isConcurrent,
      jobProcessDetails: this.processDetails(),
    };
  }

  count(status: JobExecutionStatus): number {
    return this.all.filter((execution) => execution.status === status).length;
  }

  /** Drops every timer. The job is of no further use. */
  dispose(): void {
    this.stopOffering();
    clearTimeout(this.canceling);
    for (const { timer } of this.timeouts.values()) {
      clearTimeout(timer);
    }
    this.timeouts.clear();
  }

  /** True while AWS still offers a running job, true for a canceled one, absent once completed. */
  private get isConcurrent(): boolean | undefined {
    if (this.status === "COMPLETED") {
      return undefined;
    }
    return this.status === "CANCELED" || this.notOffered.length > 0;
  }

  /** AWS offers the first thing on its own, and the minutes count from then. */
  private startOffering(): void {
    const { maximumPerMinute = this.notOffered.length } =
      this.request.jobExecutionsRolloutConfig ?? {};

    this.offers = [
      setTimeout(() => this.offer(maximumPerMinute - 1), this.pace.offerDelayMs),
      setInterval(() => this.offer(maximumPerMinute), this.pace.minuteMs),
    ];
    this.offer(1);
  }

  private stopOffering(): void {
    for (const timer of this.offers) {
      clearTimeout(timer);
    }
  }

  private offer(count: number): void {
    const offered = this.notOffered.slice(0, count);
    this.notOffered = this.notOffered.slice(count);
    this.lastOffered = [...this.lastOffered, ...offered].slice(-1);

    if (this.notOffered.length === 0) {
      this.stopOffering();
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

    const timeoutMs = minutes * this.pace.minuteMs;
    this.timeouts.set(execution, {
      at: Date.now() + timeoutMs,
      timer: setTimeout(() => this.change(execution, "TIMED_OUT"), timeoutMs),
    });
  }

  private settle(): void {
    if (this.status !== "IN_PROGRESS") {
      return;
    }

    const abortComment = this.findAbort();
    if (abortComment !== undefined) {
      this.isAborted = true;
      this.stop({ reasonCode: "ABORT_CANCEL", comment: abortComment, force: false });
      return;
    }

    const isEverybodyDone =
      this.notOffered.length === 0 && this.all.every((execution) => !execution.isPending);
    if (isEverybodyDone) {
      this.status = "COMPLETED";
      this.completedAt = Date.now();
      this.lastUpdatedAt = this.completedAt;
      this.listener.onJob(this);
    }
  }

  /** AWS's comment on the first abort rule that is met. It counts every execution that ended. */
  private findAbort(): string | undefined {
    const completed = this.all.filter((execution) => !execution.isPending).length;

    for (const criteria of this.request.abortConfig?.criteriaList ?? []) {
      const { failureType, minNumberOfExecutedThings, thresholdPercentage } = criteria;
      const failed = FAILURES[failureType].reduce((sum, status) => sum + this.count(status), 0);
      const isMet =
        failed > 0 &&
        completed >= minNumberOfExecutedThings &&
        (failed / completed) * 100 >= thresholdPercentage;

      if (isMet) {
        return (
          `Abort criteria for failure type ${failureType} with threshold ` +
          `${thresholdPercentage.toFixed(2)}% met. Total completed executions: ${completed}, ` +
          `total ${failureType} executions: ${failed}`
        );
      }
    }
    return undefined;
  }

  /** A queued execution outlives its job for a while, and its unit can still start and report. */
  private stop(cancellation: CancelJobRequest): void {
    this.stopOffering();
    this.cancellation = cancellation;
    this.status = "CANCELED";
    this.lastUpdatedAt = Date.now();
    this.canceling = setTimeout(
      () => this.cancelExecutions(cancellation.force),
      this.pace.cancelDelayMs,
    );
    this.listener.onJob(this);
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

  /** `processingTargets` is the thing AWS offered last, and not the ones that still wait. */
  private processDetails() {
    const isOffering = this.lastOffered.length > 0 && this.notOffered.length > 0;

    return {
      processingTargets: isOffering ? this.lastOffered : undefined,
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
