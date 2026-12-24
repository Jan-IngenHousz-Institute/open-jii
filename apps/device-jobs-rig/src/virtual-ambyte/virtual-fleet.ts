import type { Rig } from "../rig/rig.ts";
import type { Behaviour } from "./behaviour.ts";
import { VirtualAmbyte } from "./virtual-ambyte.ts";
import type { AmbyteWaits } from "./virtual-ambyte.ts";

export interface FleetMember {
  readonly thingName: string;
  readonly behaviour: Behaviour;
}

export interface FleetSettings {
  readonly members: readonly FleetMember[];
  readonly runningVersion: string;
  readonly trustedKeyDigest?: string;
  readonly waits: AmbyteWaits;
  readonly recoversAfter?: number;
}

/** Virtual Ambytes that share one process and one rig, each with its own certificate. */
export class VirtualFleet {
  private constructor(readonly units: readonly VirtualAmbyte[]) {}

  static async create(rig: Rig, { members, ...settings }: FleetSettings): Promise<VirtualFleet> {
    const units = await Promise.all(
      members.map(async ({ thingName, behaviour }) => {
        const hasJobsPolicy = behaviour !== "no-jobs-policy";
        const issued = await rig.issueCertificate({ thingName, hasJobsPolicy });

        return new VirtualAmbyte({
          ...settings,
          ...issued,
          behaviour,
          endpoint: rig.mqttUrl,
          clientId: thingName,
          authority: rig.authorityCertificate,
        });
      }),
    );

    return new VirtualFleet(units);
  }

  start(): void {
    for (const unit of this.units) {
      unit.start();
    }
  }

  async stop(): Promise<void> {
    await Promise.all(this.units.map((unit) => unit.stop()));
  }
}
