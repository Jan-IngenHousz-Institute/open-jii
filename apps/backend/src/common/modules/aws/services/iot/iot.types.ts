export interface CreateThingInput {
  thingName: string;
  attributes: Record<string, string>;
}

export interface CreatedThing {
  thingName: string;
  thingArn: string;
}

export interface CertificateResult {
  certificateId: string;
  certificateArn: string;
  certificatePem: string;
  publicKey: string;
  privateKey: string;
}

export type CertificateStatus = "ACTIVE" | "INACTIVE" | "REVOKED";

/**
 * Broker connectivity of one thing from the fleet index. `lastSeenAt` is the
 * ISO timestamp of the last connectivity state change; null when the index has
 * never recorded one.
 */
export interface ThingConnectivity {
  thingName: string;
  connected: boolean;
  lastSeenAt: string | null;
}

export type DeviceJobStatus =
  | "SCHEDULED"
  | "IN_PROGRESS"
  | "COMPLETED"
  | "CANCELED"
  | "DELETION_IN_PROGRESS";

export type DeviceJobExecutionStatus =
  | "QUEUED"
  | "IN_PROGRESS"
  | "SUCCEEDED"
  | "FAILED"
  | "TIMED_OUT"
  | "REJECTED"
  | "REMOVED"
  | "CANCELED";

export interface CreateDeviceJobInput {
  /** At most 64 letters, digits, hyphens and underscores. */
  jobId: string;
  /** Thing ARNs, at most 100 of them. */
  targets: string[];
  document: Record<string, string>;
  description: string;
  maximumPerMinute: number;
  /** AWS cancels the job once this share of its executions failed, with at least `minimumExecuted` run. */
  abort: { failedPercentage: number; minimumExecuted: number };
  inProgressTimeoutMinutes: number;
}

export interface DeviceJob {
  jobId: string;
  status: DeviceJobStatus;
  description: string | null;
  targets: string[];
  /** Empty once every target has been offered the job. */
  processingTargets: string[];
  /** Why the job was cancelled, in the words of AWS's abort rule or of whoever cancelled it. */
  reasonCode: string | null;
  comment: string | null;
  createdAt: Date | null;
  completedAt: Date | null;
}

export interface DeviceJobExecution {
  thingArn: string;
  status: DeviceJobExecutionStatus;
  queuedAt: Date | null;
  startedAt: Date | null;
  lastUpdatedAt: Date | null;
}

export interface DeviceJobExecutionReport extends DeviceJobExecution {
  /** What the device said about itself, such as why it failed and the version it runs. */
  statusDetails: Record<string, string>;
}
