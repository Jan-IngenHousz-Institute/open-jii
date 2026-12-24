import { CertificateAuthority } from "../certificates/certificate-authority.ts";
import type { KeyAndCertificate } from "../certificates/certificate-authority.ts";
import { DeviceJobsService } from "./device-jobs-service.ts";
import { DownloadEndpoint } from "./download-endpoint.ts";
import { HttpEndpoint } from "./http-endpoint.ts";
import { JobRegistry } from "./job-registry.ts";
import { JobsApi } from "./jobs-api.ts";
import { JobsBroker } from "./jobs-broker.ts";
import type { ThingIdentity } from "./jobs-broker.ts";
import { listenLocally } from "./local-server.ts";
import { ObjectStore } from "./object-store.ts";
import { ObjectsApi } from "./objects-api.ts";
import { ThrottleApi } from "./throttle-api.ts";
import { Throttle } from "./throttle.ts";

export interface RigSettings {
  readonly httpPort: number;
  readonly mqttPort: number;
  readonly downloadPort: number;
  /** How long the rig's minute lasts, for the pacing and the in-progress timeout. */
  readonly minuteMs: number;
  readonly certificateDirectory: string;
}

/** AWS IoT Jobs and the image bucket, in one process on this machine. */
export class Rig {
  private constructor(
    readonly jobs: JobRegistry,
    private readonly authority: CertificateAuthority,
    private readonly broker: JobsBroker,
    private readonly http: HttpEndpoint,
    private readonly downloads: DownloadEndpoint,
    readonly httpUrl: string,
    readonly mqttUrl: string,
    readonly downloadUrl: string,
  ) {}

  static async start(settings: RigSettings): Promise<Rig> {
    const authority = await CertificateAuthority.create(settings.certificateDirectory);
    const server = await authority.issueForServer();

    let downloadUrl = "";
    const jobs = new JobRegistry(settings.minuteMs);
    const objects = new ObjectStore(() => downloadUrl);
    const throttle = new Throttle();

    const broker = await JobsBroker.create(
      new DeviceJobsService(jobs, objects),
      jobs,
      server,
      authority.certificate,
    );
    const downloads = new DownloadEndpoint(objects, server);
    const http = new HttpEndpoint(
      new JobsApi(jobs, throttle),
      new ObjectsApi(objects),
      new ThrottleApi(throttle),
    );

    downloadUrl = `https://127.0.0.1:${await listenLocally(downloads.server, settings.downloadPort)}`;
    const mqttUrl = `mqtts://127.0.0.1:${await listenLocally(broker.server, settings.mqttPort)}`;
    const httpUrl = `http://127.0.0.1:${await listenLocally(http.server, settings.httpPort)}`;

    return new Rig(jobs, authority, broker, http, downloads, httpUrl, mqttUrl, downloadUrl);
  }

  /** What a client has to trust to reach the broker and the downloads. */
  get authorityCertificate(): string {
    return this.authority.certificate;
  }

  async issueCertificate(identity: ThingIdentity): Promise<KeyAndCertificate> {
    const issued = await this.authority.issueForThing(identity.thingName);
    this.broker.attach(issued.certificate, identity);

    return issued;
  }

  async stop(): Promise<void> {
    this.jobs.dispose();
    await this.broker.stop();

    this.http.server.closeAllConnections();
    this.downloads.server.closeAllConnections();
    this.http.server.close();
    this.downloads.server.close();
    this.broker.server.close();
  }
}
