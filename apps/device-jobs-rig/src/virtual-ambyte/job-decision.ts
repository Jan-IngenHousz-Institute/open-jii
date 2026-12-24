/**
 * Copied from the Ambyte firmware at commit 2f97061090 (v2.25.1):
 *   components/iot_jobs/iot_jobs_plan.c   which job a unit acts on, in this order
 *   components/ota_update/ota_update.c    the size limits in ota_update_request_job
 * The reasons are the firmware's own words. When the firmware changes, change this file and the
 * commit above together.
 */

/** A job document as a unit reads it: a member that is absent or not a string is left out. */
export interface JobDocument {
  readonly operation?: string;
  readonly family?: string;
  readonly version?: string;
  readonly sha256?: string;
  readonly url?: string;
}

export interface UnitState {
  readonly family: string;
  readonly runningVersion: string;
  /** A new image was booted and did not prove itself healthy yet. */
  readonly isPendingVerify: boolean;
  /** The last image the unit applied came from this job. */
  readonly hasAppliedThisJob: boolean;
}

export type JobDecision =
  | { readonly action: "reject" | "succeed" | "fail" | "defer"; readonly reason: string }
  | { readonly action: "install"; readonly order: InstallOrder };

export interface InstallOrder {
  readonly version: string;
  readonly sha256: string;
  readonly url: string;
}

const SHA256_HEX = /^[0-9a-fA-F]{64}$/;
const URL_LIMIT_BYTES = 2048;
const VERSION_LIMIT_BYTES = 40;

const withoutLeadingV = (version: string) => version.replace(/^[vV]/, "");

/** `v1.3.0` and `1.3.0` are one version. Anything else, a build between releases too, is not. */
export function isSameVersion(first: string, second: string): boolean {
  const bare = withoutLeadingV(first);
  return bare !== "" && bare === withoutLeadingV(second);
}

export function decideJob(document: JobDocument, unit: UnitState): JobDecision {
  const { operation, family, version, sha256, url } = document;

  if (operation !== "firmware-update") {
    return { action: "reject", reason: "unsupported operation" };
  }
  if (family !== unit.family) {
    return { action: "reject", reason: "job is for another device family" };
  }
  if (!version) {
    return { action: "reject", reason: "job document has no version" };
  }
  if (unit.isPendingVerify) {
    return { action: "defer", reason: "waiting for the running image to be confirmed" };
  }
  if (isSameVersion(version, unit.runningVersion)) {
    return { action: "succeed", reason: "running this version" };
  }
  if (unit.hasAppliedThisJob) {
    return { action: "fail", reason: "new image rolled back after reboot" };
  }
  if (sha256 === undefined || !SHA256_HEX.test(sha256)) {
    return { action: "reject", reason: "job document has no valid sha256" };
  }
  if (!url?.startsWith("https://")) {
    return { action: "reject", reason: "job document has no https url" };
  }

  const isTooLong =
    Buffer.byteLength(url) >= URL_LIMIT_BYTES || Buffer.byteLength(version) >= VERSION_LIMIT_BYTES;
  if (isTooLong) {
    return { action: "reject", reason: "job document exceeds device limits" };
  }

  return { action: "install", order: { version, sha256, url } };
}
