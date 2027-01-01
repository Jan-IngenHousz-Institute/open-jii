import { join } from "node:path";
import { parseArgs } from "node:util";
import { z } from "zod";

import type { RigSettings } from "../rig/rig.ts";
import { BEHAVIOURS } from "../virtual-ambyte/behaviour.ts";
import type { Behaviour } from "../virtual-ambyte/behaviour.ts";
import { ImageCheck, PRODUCTION_KEY_DIGEST } from "../virtual-ambyte/image-check.ts";
import type { FleetMember, FleetSettings } from "../virtual-ambyte/virtual-fleet.ts";

const zPort = z.coerce.number().int().min(0).max(65_535);
const zSeconds = z.coerce.number().positive();
const zCount = z.coerce.number().int().min(0).default(0);

const zNamedThing = z.string().transform((value, context): FleetMember => {
  const separator = value.lastIndexOf("=");
  const behaviour = z.enum(BEHAVIOURS).safeParse(value.slice(separator + 1));

  if (separator < 1 || !behaviour.success) {
    context.addIssue(`"${value}" is not <thing name>=<${BEHAVIOURS.join("|")}>`);
    return z.NEVER;
  }
  return { thingName: value.slice(0, separator), behaviour: behaviour.data };
});

const zOptions = z.object({
  healthy: zCount,
  "rolls-back": zCount,
  busy: zCount,
  "never-connects": zCount,
  "no-jobs-policy": zCount,
  "protects-before-install": zCount,
  "protects-during-install": zCount,
  "refuses-signature": zCount,
  thing: z.array(zNamedThing).default([]),
  prefix: z.string().default("virtual-ambyte"),
  "running-version": z.string().default("2.24.0"),
  "trusted-key": z
    .string()
    .transform((value) => value.replace(/^fw-rsa3072:/, ""))
    .pipe(z.string().regex(/^[0-9a-f]{64}$/, "a key digest is 64 lower-case hex characters"))
    .default(PRODUCTION_KEY_DIGEST),
  "retry-seconds": zSeconds.default(10),
  "reboot-seconds": zSeconds.default(2),
  "health-gate-seconds": zSeconds.default(5),
  "recovers-after": z.coerce.number().int().min(1).optional(),
  "minute-seconds": zSeconds.default(60),
  "offer-seconds": zSeconds.default(3),
  "cancel-seconds": zSeconds.default(7),
  "http-port": zPort.default(8930),
  "mqtt-port": zPort.default(8931),
  "download-port": zPort.default(8932),
});

type Options = z.infer<typeof zOptions>;

/** What `pnpm --filter device-jobs-rig start` takes on its command line. */
export class RigOptions {
  private constructor(private readonly options: Options) {}

  static parse(args: string[]): RigOptions {
    const names = Object.keys(zOptions.shape);
    const { values } = parseArgs({
      args: args.filter((arg) => arg !== "--"),
      options: Object.fromEntries(
        names.map((name) => [name, { type: "string", multiple: name === "thing" }]),
      ),
    });

    const parsed = zOptions.safeParse(values);
    if (!parsed.success) {
      throw new Error(z.prettifyError(parsed.error));
    }

    const options = new RigOptions(parsed.data);
    options.checkSignatureBehaviour();

    return options;
  }

  private checkSignatureBehaviour(): void {
    const { members, runningVersion } = this.fleet;
    const refusesSignatures = members.some(({ behaviour }) => behaviour === "refuses-signature");

    if (refusesSignatures && !ImageCheck.checksSignaturesOn(runningVersion)) {
      throw new Error(
        `An Ambyte on ${runningVersion} checks no signature, so it cannot refuse one. ` +
          "Start refuses-signature units with --running-version 2.12.0 or later.",
      );
    }
  }

  get rig(): RigSettings {
    return {
      httpPort: this.options["http-port"],
      mqttPort: this.options["mqtt-port"],
      downloadPort: this.options["download-port"],
      minuteMs: this.options["minute-seconds"] * 1000,
      offerDelayMs: this.options["offer-seconds"] * 1000,
      cancelDelayMs: this.options["cancel-seconds"] * 1000,
      certificateDirectory: join(import.meta.dirname, "../../.certificates"),
    };
  }

  get fleet(): FleetSettings {
    return {
      members: this.members,
      runningVersion: this.options["running-version"],
      trustedKeyDigest: this.options["trusted-key"],
      recoversAfter: this.options["recovers-after"],
      waits: {
        retryMs: this.options["retry-seconds"] * 1000,
        rebootMs: this.options["reboot-seconds"] * 1000,
        healthGateMs: this.options["health-gate-seconds"] * 1000,
      },
    };
  }

  /** Counted units are numbered on from one behaviour to the next. Three healthy ones by default. */
  private get members(): FleetMember[] {
    const { prefix, thing: named } = this.options;
    const counted = BEHAVIOURS.flatMap((behaviour): Behaviour[] =>
      Array.from({ length: this.options[behaviour] }, () => behaviour),
    );
    const isUnspecified = named.length === 0 && counted.length === 0;
    const behaviours = isUnspecified
      ? Array.from({ length: 3 }, () => "healthy" as const)
      : counted;

    return [
      ...named,
      ...behaviours.map((behaviour, index) => ({
        thingName: `${prefix}-${String(index + 1).padStart(3, "0")}`,
        behaviour,
      })),
    ];
  }
}
