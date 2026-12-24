/**
 * Copied from the Ambyte firmware at commit 2f97061090 (v2.25.1):
 *   components/iot_jobs/iot_jobs.c          the topics, the two grants, the report's body
 *   components/mqtt_client/mqtt_client.c    MQTT 5, the keepalive, the largest inbound message
 */
import { connect } from "mqtt";
import type { MqttClient } from "mqtt";
import { EventEmitter } from "node:events";

const LARGEST_MESSAGE_BYTES = 16_384;
const KEEPALIVE_SECONDS = 300;
const RECONNECT_MS = 1000;
/** `json_escape` leaves them out. A version from a job document can carry them into a reason. */
const CONTROL_CHARACTERS = /\p{Cc}/gu;

export interface MqttIdentity {
  /** `mqtts://<host>:<port>` */
  readonly endpoint: string;
  /** The thing name. The jobs policy reaches no topic under another client id. */
  readonly clientId: string;
  readonly certificate: string;
  readonly key: string;
  /** The one authority to trust for the broker and the downloads. The public ones if absent. */
  readonly authority?: string;
}

export interface JobReport {
  readonly status: "IN_PROGRESS" | "SUCCEEDED" | "FAILED" | "REJECTED";
  readonly reason: string;
  readonly runningVersion: string;
}

interface JobsConnectionEvents {
  /** The broker granted both job subscriptions on this connection. */
  granted: [];
  refused: [];
  message: [string];
  /** A message above the firmware's limit, which it drops without an answer. */
  dropped: [number];
  failed: [string];
}

/** A unit's connection to its job topics, from switching comms on to switching them off. */
export class JobsConnection extends EventEmitter<JobsConnectionEvents> {
  private readonly client: MqttClient;
  private readonly topic: string;
  private isGranted = false;

  constructor(identity: MqttIdentity) {
    super();
    this.topic = `$aws/things/${identity.clientId}/jobs`;
    this.client = connect(identity.endpoint, {
      clientId: identity.clientId,
      cert: identity.certificate,
      key: identity.key,
      ca: identity.authority,
      protocolVersion: 5,
      clean: true,
      keepalive: KEEPALIVE_SECONDS,
      reconnectPeriod: RECONNECT_MS,
      resubscribe: false,
    });

    this.client.on("connect", () => void this.subscribe());
    this.client.on("message", (topic, payload) => this.receive(topic, payload));
    this.client.on("close", () => {
      this.isGranted = false;
    });
    this.client.on("error", (error) => this.emit("failed", error.message));
  }

  get isOnline(): boolean {
    return this.client.connected;
  }

  /** A publish without both grants would be refused, so a unit without them stays silent. */
  get isAuthorized(): boolean {
    return this.isOnline && this.isGranted;
  }

  async askForNextJob(): Promise<void> {
    if (this.isAuthorized) {
      await this.client.publishAsync(`${this.topic}/$next/get`, "{}", { qos: 1 });
    }
  }

  async report(jobId: string, { status, reason, runningVersion }: JobReport): Promise<void> {
    if (this.isAuthorized) {
      const body = JSON.stringify({
        status,
        statusDetails: { reason: reason.replaceAll(CONTROL_CHARACTERS, ""), runningVersion },
      });
      await this.client.publishAsync(`${this.topic}/${jobId}/update`, body, { qos: 1 });
    }
  }

  async close(): Promise<void> {
    this.removeAllListeners();
    await this.client.endAsync();
  }

  private async subscribe(): Promise<void> {
    const grants = await Promise.all([
      this.isSubscribed(`${this.topic}/notify-next`),
      this.isSubscribed(`${this.topic}/$next/get/+`),
    ]);

    this.isGranted = grants.every(Boolean);
    this.emit(this.isGranted ? "granted" : "refused");
  }

  private async isSubscribed(filter: string): Promise<boolean> {
    try {
      await this.client.subscribeAsync(filter, { qos: 1 });
      return true;
    } catch {
      return false;
    }
  }

  private receive(topic: string, payload: Buffer): void {
    if (payload.length > LARGEST_MESSAGE_BYTES) {
      this.emit("dropped", payload.length);
      return;
    }
    if (!topic.endsWith("/rejected")) {
      this.emit("message", payload.toString("utf8"));
    }
  }
}
