import { Aedes } from "aedes";
import type { Client } from "aedes";
import { X509Certificate } from "node:crypto";
import { TLSSocket, createServer } from "node:tls";
import type { Server } from "node:tls";

import type { KeyAndCertificate } from "../certificates/certificate-authority.ts";
import { DeviceError } from "./device-error.ts";
import type { DeviceJobsService } from "./device-jobs-service.ts";
import type { JobRegistry } from "./job-registry.ts";

const JOBS_TOPIC = /^\$aws\/things\/([^/]+)\/jobs\/(.+)$/;
/**
 * What the platform's jobs policy allows under `$aws/things/<thing>/jobs/`, as
 * infrastructure/modules/iot-core/main.tf has it. A policy compares the `+` of a subscription as a
 * plain character, so only these three filters pass.
 */
const MAY_SUBSCRIBE = /^(notify-next|\$next\/get\/\+|\+\/update\/\+)$/;
const MAY_PUBLISH = /^(\$next\/get|.+\/update)$/;

export interface ThingIdentity {
  readonly thingName: string;
  /** Whether the certificate carries the policy that lets it reach its job topics. */
  readonly hasJobsPolicy: boolean;
}

/** MQTT over mutual TLS for the reserved job topics, and for no other topic. */
export class JobsBroker {
  readonly server: Server;

  private readonly identities = new Map<string, ThingIdentity>();
  private readonly announced = new Map<string, string | undefined>();

  private constructor(
    private readonly broker: Aedes,
    private readonly service: DeviceJobsService,
    private readonly jobs: JobRegistry,
    server: KeyAndCertificate,
    authority: string,
  ) {
    this.server = createServer(
      {
        key: server.key,
        cert: server.certificate,
        ca: [authority],
        requestCert: true,
        rejectUnauthorized: true,
      },
      (socket) => broker.handle(socket),
    );

    broker.authorizeSubscribe = (client, subscription, done) =>
      done(null, this.reaches(client, subscription.topic, MAY_SUBSCRIBE) ? subscription : null);
    broker.authorizePublish = (client, packet, done) =>
      done(
        client === null || this.reaches(client, packet.topic, MAY_PUBLISH)
          ? null
          : new Error("Refused"),
      );
    broker.on("publish", (packet, client) => {
      if (client) {
        this.receive(packet.topic, Buffer.from(packet.payload));
      }
    });

    jobs.on("execution", ({ thingName }) => this.notify(thingName));
  }

  static async create(
    service: DeviceJobsService,
    jobs: JobRegistry,
    server: KeyAndCertificate,
    authority: string,
  ): Promise<JobsBroker> {
    return new JobsBroker(await Aedes.createBroker(), service, jobs, server, authority);
  }

  attach(certificate: string, identity: ThingIdentity): void {
    this.identities.set(new X509Certificate(certificate).fingerprint256, identity);
  }

  async stop(): Promise<void> {
    await new Promise<void>((resolve) => this.broker.close(resolve));
  }

  /** The jobs policy names `${iot:Connection.Thing.ThingName}`, so the client id has to match. */
  private reaches(client: Client, topic: string, allowed: RegExp): boolean {
    const { conn } = client;
    if (!(conn instanceof TLSSocket)) {
      return false;
    }

    const identity = this.identities.get(conn.getPeerCertificate().fingerprint256);
    const [, thingName, request = ""] = JOBS_TOPIC.exec(topic) ?? [];

    return (
      identity?.hasJobsPolicy === true &&
      identity.thingName === client.id &&
      identity.thingName === thingName &&
      allowed.test(request)
    );
  }

  private receive(topic: string, payload: Buffer): void {
    const [, thingName = "", request = ""] = JOBS_TOPIC.exec(topic) ?? [];

    try {
      this.publish(`${topic}/accepted`, this.service.answer(thingName, request, payload));
    } catch (error) {
      if (!(error instanceof DeviceError)) {
        throw error;
      }
      this.publish(`${topic}/rejected`, this.service.refuse(error, payload));
    }
  }

  /** `notify-next` is sent only when another execution comes first, as the device API words it. */
  private notify(thingName: string): void {
    const prefix = `$aws/things/${thingName}/jobs`;
    const next = this.jobs.pendingFor(thingName).at(0)?.job.id;
    const isAnnounced = this.announced.has(thingName) && this.announced.get(thingName) === next;

    this.publish(`${prefix}/notify`, this.service.pending(thingName));
    if (!isAnnounced) {
      this.announced.set(thingName, next);
      this.publish(`${prefix}/notify-next`, this.service.next(thingName));
    }
  }

  private publish(topic: string, body: object): void {
    this.broker.publish(
      {
        cmd: "publish",
        topic,
        payload: Buffer.from(JSON.stringify(body)),
        qos: 1,
        retain: false,
        dup: false,
      },
      (error) => {
        if (error) {
          console.error(error);
        }
      },
    );
  }
}
