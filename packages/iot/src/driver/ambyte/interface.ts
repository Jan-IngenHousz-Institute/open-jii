/** Events emitted by the Ambyte driver */
export interface AmbyteStreamEvents extends Record<string, unknown> {
  /** A console reply finished collecting (the prompt came back). */
  receivedReply: string;
  /** A service response passed its framing and CRC checks. */
  receivedFrame: { correlation: number; body: Record<string, unknown> };
  bufferOverflow: { discardedBytes: number };
}

export type AmbyteScheduleSource = "NONE" | "INSTALLED" | "EMBEDDED_DEFAULT" | "EMBEDDED_FALLBACK";

/** The loaded program `identity` reports, from one program generation. */
export interface AmbyteScheduleState {
  /** Null while the unit has no consistent snapshot. */
  source: AmbyteScheduleSource | null;
  /** Lowercase SHA-256 of the loaded YAML bytes. */
  sha256: string | null;
  workbookVersionId: string | null;
  /** Release provenance, only for a verified installed program. */
  scriptVersion: string | null;
}

/** The formats of the measurements an Ambyte keeps, by number, as its firmware declares them. */
export interface AmbyteStorage {
  /** The formats this firmware reads, ascending. */
  readable: number[];
  written: number;
  /** The format the firmware it can fall back to writes. */
  fallback: number;
}

/** `identity`, console contract v1. A field the unit cannot read is null. */
export interface AmbyteIdentity {
  /** Wi-Fi station MAC, uppercase and colon separated. */
  mac: string | null;
  /** The MQTT client id the unit resolved at boot. */
  thingName: string | null;
  /** The compiled application version, never a stored provisioning string. */
  firmware: string | null;
  contract: 1;
  schedule: AmbyteScheduleState;
  capabilities: string[];
  /** Null on firmware that declares none. */
  storage: AmbyteStorage | null;
}

/** The RTC as the unit read it back, in UTC. */
export interface AmbyteClockReading {
  epochSeconds: number;
  /** `YYYY-MM-DD HH:MM:SS`. */
  utc: string;
}

/** `svc.version`, service v1. */
export interface AmbyteServiceVersion {
  /** 16 lowercase hex digits naming the unit's service store instance. */
  store: string;
  actions: string[];
  highestId: string;
}
