/**
 * A stand-in for an Ambyte that answers AWS IoT jobs, copied from the firmware at commit
 * 2f97061090 (v2.25.1):
 *   components/iot_jobs/iot_jobs.c        what a unit does with each decision, and when it asks
 *   components/ota_update/ota_update.c    the install, the reboot, the confirmation, the rollback
 *   docs/power-protect.md                 where a unit that protects its battery stops
 * It keeps the firmware's order of steps. Where the two disagree, the firmware is right.
 */
import { EventEmitter } from "node:events";
import { setTimeout as sleep } from "node:timers/promises";
import { z } from "zod";

import { AppImage } from "./app-image.ts";
import type { Behaviour } from "./behaviour.ts";
import { ImageCheck, PRODUCTION_KEY_DIGEST } from "./image-check.ts";
import type { RunningImage } from "./image-check.ts";
import { DownloadError, ImageDownload } from "./image-download.ts";
import { decideJob } from "./job-decision.ts";
import type { InstallOrder } from "./job-decision.ts";
import { JobsConnection } from "./jobs-connection.ts";
import type { JobReport, MqttIdentity } from "./jobs-connection.ts";
import { StorageManifest } from "./storage-manifest.ts";

/** No RSA key has this digest, so a unit that trusts it refuses every signature. */
const NO_KEY_DIGEST = "0".repeat(64);
/** `OTA_CONFIRM_TIMEOUT_S` and `OTA_CONNECT_POLL_MS` */
const HEALTH_GATE_MS = 300_000;
const HEALTH_POLL_MS = 1000;
/** A failed install waits for its connection, then `JOBS_AUTH_WAIT_MS` for its grants. */
const GRANT_WAIT_MS = HEALTH_GATE_MS + 30_000;
const GRANT_POLL_MS = 500;
const GITHUB_PAGE = /\/(blob|tree)\//;

export interface AmbyteWaits {
  /** Until a unit that could not start a job asks again. */
  readonly retryMs: number;
  readonly rebootMs: number;
  /** How long a unit waits for a broken image to get online before it goes back. */
  readonly healthGateMs: number;
}

export interface AmbyteSettings extends MqttIdentity {
  readonly behaviour: Behaviour;
  readonly runningVersion: string;
  readonly waits: AmbyteWaits;
  /** `ambyte`, unless a test wants a unit of another family. */
  readonly family?: string;
  readonly trustedKeyDigest?: string;
  /** After how many retries a busy or protecting unit recovers. Never, if absent. */
  readonly recoversAfter?: number;
}

interface VirtualAmbyteEvents {
  /** What the unit does, for a person to read. */
  activity: [string];
}

const zText = z.string().optional().catch(undefined);
const zExecutionMessage = z.object({
  execution: z.object({
    jobId: z.string(),
    jobDocument: z
      .object({ operation: zText, family: zText, version: zText, sha256: zText, url: zText })
      .catch({}),
  }),
});

export class VirtualAmbyte extends EventEmitter<VirtualAmbyteEvents> {
  private readonly family: string;
  private readonly trustedKeyDigest: string;
  private readonly downloads: ImageDownload;
  private readonly stopping = new AbortController();

  private running: RunningImage;
  /** The unit keeps this over a reboot, so a rolled back image is not installed again. */
  private appliedJobId: string | undefined;
  private activeJobId: string | undefined;
  private isPendingVerify = false;
  private isProtecting: boolean;
  private retries = 0;
  private connection: JobsConnection | undefined;
  private retry: NodeJS.Timeout | undefined;

  constructor(private readonly settings: AmbyteSettings) {
    super();
    const { authority, behaviour, family, runningVersion, trustedKeyDigest } = settings;

    this.family = family ?? "ambyte";
    this.trustedKeyDigest =
      behaviour === "refuses-signature"
        ? NO_KEY_DIGEST
        : (trustedKeyDigest ?? PRODUCTION_KEY_DIGEST);
    this.downloads = new ImageDownload(authority === undefined ? undefined : [authority]);
    this.running = {
      version: runningVersion.replace(/^[vV]/, ""),
      manifest: StorageManifest.FIRST,
    };
    this.isProtecting = behaviour === "protects-before-install";
  }

  get thingName(): string {
    return this.settings.clientId;
  }

  get behaviour(): Behaviour {
    return this.settings.behaviour;
  }

  start(): void {
    if (this.behaviour === "never-connects") {
      this.emit("activity", "stays offline");
      return;
    }
    this.connect();
  }

  async stop(): Promise<void> {
    this.stopping.abort();
    clearTimeout(this.retry);
    await this.disconnect();
  }

  private connect(): void {
    if (this.isStopped) {
      return;
    }

    const connection = new JobsConnection(this.settings);
    connection.on("granted", () => {
      this.emit("activity", `online with ${this.running.version}`);
      this.follow(connection.askForNextJob());
    });
    connection.on("refused", () =>
      this.emit("activity", "online, but the broker refused its job topics"),
    );
    connection.on("dropped", (bytes) =>
      this.emit("activity", `dropped a message of ${bytes} bytes`),
    );
    connection.on("failed", (error) => this.emit("activity", `cannot connect: ${error}`));
    connection.on("message", (message) => this.follow(this.receive(message)));

    this.connection = connection;
  }

  private async disconnect(): Promise<void> {
    const connection = this.connection;
    this.connection = undefined;
    await connection?.close();
  }

  private get isStopped(): boolean {
    return this.stopping.signal.aborted;
  }

  /** Whatever a stop interrupts ends quietly. Any other error is a fault in the rig. */
  private follow(work: Promise<void>): void {
    work.catch((error: unknown) => {
      if (!this.isStopped) {
        throw error;
      }
    });
  }

  private async receive(message: string): Promise<void> {
    const parsed = zExecutionMessage.safeParse(JSON.parse(message));
    if (!parsed.success) {
      return;
    }

    const { jobId, jobDocument } = parsed.data.execution;
    if (this.activeJobId === jobId) {
      return;
    }

    const decision = decideJob(jobDocument, {
      family: this.family,
      runningVersion: this.running.version,
      isPendingVerify: this.isPendingVerify,
      hasAppliedThisJob: this.appliedJobId === jobId,
    });

    switch (decision.action) {
      case "reject":
        return this.report(jobId, "REJECTED", decision.reason);
      case "succeed":
        return this.report(jobId, "SUCCEEDED", decision.reason);
      case "fail":
        return this.report(jobId, "FAILED", decision.reason);
      case "defer":
        this.emit("activity", decision.reason);
        return;
      case "install":
        return this.admit(jobId, decision.order);
    }
  }

  /** The maintenance worker takes one update at a time, whichever job it came from. */
  private async admit(jobId: string, order: InstallOrder): Promise<void> {
    const isBusy =
      this.activeJobId !== undefined || (this.behaviour === "busy" && !this.hasRecovered);
    if (isBusy) {
      this.retryLater("busy with another maintenance task");
      return;
    }

    this.activeJobId = jobId;
    if (GITHUB_PAGE.test(order.url)) {
      return this.fail(jobId, "bad url: a GitHub web page, not a file");
    }
    if (this.protectsItsBattery) {
      this.activeJobId = undefined;
      this.retryLater("protects its battery, power_protect");
      return;
    }

    await this.report(jobId, "IN_PROGRESS", "downloading");
    await this.disconnect();
    await this.install(jobId, order);
  }

  private async install(jobId: string, order: InstallOrder): Promise<void> {
    this.isProtecting ||= this.behaviour === "protects-during-install";
    if (this.protectsItsBattery) {
      this.activeJobId = undefined;
      this.retryLater("protects its battery during the install, power_protect");
      this.connect();
      return;
    }

    const image = await this.download(order);
    if (typeof image === "string") {
      this.connect();
      return this.fail(jobId, image);
    }

    this.appliedJobId = jobId;
    this.activeJobId = undefined;
    await this.bootInto(image);
  }

  /** The image to boot, or the reason there is none. */
  private async download(order: InstallOrder): Promise<RunningImage | string> {
    try {
      const image = new AppImage(await this.downloads.fetch(order.url));
      const check = new ImageCheck(this.running, this.trustedKeyDigest);

      return (
        check.refusalOf(image, order) ?? {
          version: image.version ?? "",
          manifest: image.manifest ?? StorageManifest.FIRST,
        }
      );
    } catch (error) {
      if (error instanceof DownloadError) {
        return error.message;
      }
      throw error;
    }
  }

  private async bootInto(image: RunningImage): Promise<void> {
    const previous = this.running;

    await this.reboot(image);
    this.isPendingVerify = true;

    if (await this.provesHealthy()) {
      this.isPendingVerify = false;
      this.emit("activity", `confirmed ${image.version}`);
      await this.connection?.askForNextJob();
      return;
    }

    this.emit("activity", `${image.version} did not get online, so it rolls back`);
    await this.disconnect();
    await this.reboot(previous);
    this.isPendingVerify = false;
    this.connect();
  }

  private async reboot(image: RunningImage): Promise<void> {
    this.emit("activity", `reboots into ${image.version}`);
    clearTimeout(this.retry);
    await this.pause(this.settings.waits.rebootMs);
    this.running = image;
  }

  /**
   * An image is healthy once it is online. A sound one gets the firmware's own time for that, so a
   * slow laptop makes no unit roll back, and only a broken one is given up after the short wait.
   */
  private async provesHealthy(): Promise<boolean> {
    const { healthGateMs } = this.settings.waits;
    if (this.behaviour === "rolls-back") {
      await this.pause(healthGateMs);
      return false;
    }

    this.connect();
    return this.waitUntil(
      () => this.connection?.isOnline === true,
      HEALTH_GATE_MS,
      Math.min(healthGateMs, HEALTH_POLL_MS),
    );
  }

  private async waitUntil(
    isReached: () => boolean,
    budgetMs: number,
    stepMs: number,
  ): Promise<boolean> {
    for (let waitedMs = 0; waitedMs < budgetMs && !isReached(); waitedMs += stepMs) {
      await this.pause(stepMs);
    }
    return isReached();
  }

  /**
   * After a failed download the unit is back online before its job topics are granted again. The
   * job stays active meanwhile, or the answer to its own question would install it once more. It
   * ends with the sending of the report, not with its acknowledgement: the next job can come first.
   */
  private async fail(jobId: string, reason: string): Promise<void> {
    const isAuthorized = () => this.connection?.isAuthorized === true;
    await this.waitUntil(isAuthorized, GRANT_WAIT_MS, GRANT_POLL_MS);

    const sent = this.report(jobId, "FAILED", reason);
    this.activeJobId = undefined;
    await sent;
  }

  /**
   * A job can arrive between the two grants. The unit then installs it without a word, and the job
   * goes from QUEUED straight to its end.
   */
  private async report(jobId: string, status: JobReport["status"], reason: string): Promise<void> {
    if (this.connection?.isAuthorized !== true) {
      this.emit("activity", `not reporting ${status}: job topics not granted on this connection`);
      return;
    }
    await this.connection.report(jobId, { status, reason, runningVersion: this.running.version });
  }

  private retryLater(reason: string): void {
    const { retryMs } = this.settings.waits;

    this.emit("activity", `${reason}, asks again in ${retryMs / 1000} s`);
    clearTimeout(this.retry);
    this.retry = setTimeout(() => {
      this.retries += 1;
      this.follow(this.connection?.askForNextJob() ?? Promise.resolve());
    }, retryMs);
  }

  private get hasRecovered(): boolean {
    return this.retries >= (this.settings.recoversAfter ?? Infinity);
  }

  private get protectsItsBattery(): boolean {
    return this.isProtecting && !this.hasRecovered;
  }

  private async pause(milliseconds: number): Promise<void> {
    await sleep(milliseconds, undefined, { signal: this.stopping.signal });
  }
}
