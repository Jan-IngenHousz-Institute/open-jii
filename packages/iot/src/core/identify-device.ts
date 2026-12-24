/**
 * Device identification: probe an unidentified transport for a known sensor
 * family and hand off to the matching connector. Never throws for silence;
 * only transport send errors propagate. The transport is never disconnected.
 */
import { AmbitDriver } from "../driver/ambit/driver.ts";
import { AMBYTE_ESCAPE_SEQUENCE, AMBYTE_FRAMING } from "../driver/ambyte/config.ts";
import { AmbyteDriver } from "../driver/ambyte/driver.ts";
import type { IDeviceDriver } from "../driver/driver-base.ts";
import { GenericCommandConnector } from "../driver/generic/command-connector.ts";
import { GenericDeviceDriver } from "../driver/generic/driver.ts";
import { MiniParDriver } from "../driver/minipar/driver.ts";
import { MultispeqDriver } from "../driver/multispeq/driver.ts";
import type { ITransportAdapter } from "../transport/interface.ts";
import type { Logger } from "../utils/logger/logger.ts";
import { defaultLogger } from "../utils/logger/logger.ts";
import type { DeviceIdentity, SensorFamily } from "./families.ts";
import { isSensorFamily, SENSOR_FAMILIES } from "./families.ts";

export interface IdentifyDeviceOptions {
  /** Per-probe reply timeout in ms (default 2000). */
  probeTimeoutMs?: number;
  /** Extra hello attempts after silence, a damaged or an unrecognized reply (default 1). */
  helloRetries?: number;
  /**
   * Quiet gap that ends the pre-probe drain of startup output, in ms (default
   * 150, capped at 1000 overall; 0 skips the drain).
   */
  settleMs?: number;
  /** Skip probing entirely and connect as this family. */
  assumeFamily?: SensorFamily;
  /**
   * Also recognise an Ambyte gateway by its console prompt. Off by default, so a host with no
   * Ambyte flow keeps such a unit on the raw fallback it has always had.
   */
  recogniseAmbyte?: boolean;
  logger?: Logger;
}

export interface IdentifiedDevice {
  family: SensorFamily;
  info: DeviceIdentity;
  connector: IDeviceDriver;
}

const HELLO_PROBE = "hello\r\n";
const INFO_PROBE = '{"command":"INFO"}\n';
const DEFAULT_PROBE_TIMEOUT_MS = 2000;
const DEFAULT_HELLO_RETRIES = 1;
const DEFAULT_SETTLE_MS = 150;
const SETTLE_CAP_MS = 1000;

/** Instantiate the concrete connector for a known sensor family. */
export function createConnectorForFamily(family: SensorFamily, logger?: Logger): IDeviceDriver {
  switch (family) {
    case "multispeq":
      return new MultispeqDriver(logger);
    case "ambit":
      return new AmbitDriver(undefined, logger);
    case "minipar":
      return new MiniParDriver(undefined, logger);
    case "ambyte":
      return new AmbyteDriver(undefined, logger);
    case "generic":
      return new GenericDeviceDriver(undefined, logger);
  }
}

interface ProbeOptions {
  timeoutMs: number;
  isComplete: (buffer: string) => boolean;
}

/**
 * Serial probe session over the transport's single data callback (concrete
 * adapters use replace semantics, so the handoff connector's initialize()
 * later displaces this listener). Resolves the buffered text once complete;
 * on timeout it resolves whatever arrived (possibly ""), since some devices
 * (miniPAR hello) reply without a trailing newline. Only send errors throw.
 */
function createProbeSession(transport: ITransportAdapter) {
  let buffer = "";
  let isDamaged = false;
  let onChunk: (() => void) | undefined;
  transport.onDataReceived((chunk) => {
    buffer += chunk;
    onChunk?.();
  });
  transport.onDataLost?.(() => {
    isDamaged = true;
  });

  /** Discard input until the line has been quiet for quietMs (capped); returns the discarded text. */
  function settle(quietMs: number): Promise<string> {
    return new Promise<string>((resolve) => {
      let quietTimer: ReturnType<typeof setTimeout> | undefined;
      const finish = () => {
        clearTimeout(quietTimer);
        clearTimeout(capTimer);
        onChunk = undefined;
        const discarded = buffer;
        buffer = "";
        resolve(discarded);
      };
      const capTimer = setTimeout(finish, Math.max(quietMs, SETTLE_CAP_MS));
      onChunk = () => {
        clearTimeout(quietTimer);
        quietTimer = setTimeout(finish, quietMs);
      };
      onChunk();
    });
  }

  async function exchange(payload: string, options: ProbeOptions): Promise<string> {
    buffer = "";
    isDamaged = false;
    await transport.send(payload);
    if (options.isComplete(buffer)) return buffer;
    return new Promise<string>((resolve) => {
      const timer = setTimeout(() => {
        onChunk = undefined;
        resolve(buffer);
      }, options.timeoutMs);
      onChunk = () => {
        if (!options.isComplete(buffer)) return;
        clearTimeout(timer);
        onChunk = undefined;
        resolve(buffer);
      };
    });
  }

  /** What is left of a damaged reply can still read as another version, so it counts as silence. */
  async function probe(payload: string, options: ProbeOptions): Promise<string> {
    const reply = await exchange(payload, options);
    return isDamaged ? "" : reply;
  }

  return { settle, probe };
}

/**
 * An Ambyte is recognised by its console, never by a JSON line naming it: such a device stays on
 * the generic path, limited to commands.
 */
function isDeclarableFamily(value: unknown): value is SensorFamily {
  return isSensorFamily(value) && value !== "ambyte";
}

const DECLARABLE_FAMILIES = SENSOR_FAMILIES.filter(isDeclarableFamily);

interface JsonHello {
  family: SensorFamily | null;
  device: string;
  name?: string;
  firmwareVersion?: string;
}

/**
 * JSON hello line carrying a string `device` key, lowercase-matched against
 * the known families (family null when unrecognized, first recognized line
 * wins). Every JSON hello carries `version`; some carry a persisted `name`.
 */
function parseJsonHello(text: string): JsonHello | null {
  let unknown: JsonHello | null = null;
  for (const line of text.split("\n")) {
    const trimmed = line.trim();
    if (!trimmed.startsWith("{")) continue;
    let parsed: unknown;
    try {
      parsed = JSON.parse(trimmed);
    } catch {
      continue; // not JSON, keep scanning
    }
    if (parsed === null || typeof parsed !== "object") continue;
    const record = parsed as Record<string, unknown>;
    if (typeof record.device !== "string") continue;
    const device = record.device.toLowerCase();
    const hello: JsonHello = {
      device,
      family: DECLARABLE_FAMILIES.find((candidate) => device.includes(candidate)) ?? null,
      name:
        typeof record.name === "string" && record.name.trim() !== ""
          ? record.name.trim()
          : record.device,
      firmwareVersion: typeof record.version === "string" ? record.version : undefined,
    };
    if (hello.family) return hello;
    unknown ??= hello;
  }
  return unknown;
}

/**
 * An ESP-IDF log line, such as `I (5321) app_main: Persistence layer ready (internal store)`. An
 * Ambyte prints them on its console while it boots, some saying "ready" or naming a MultispeQ
 * topic, and none of them is any family's hello.
 */
const ESP_IDF_LOG_LINE = /^[EWIDV] \(\d+\) [^:]+: /;

/**
 * Classify a hello reply against the known firmware signatures, weakest
 * signature last, once ESP-IDF log lines are dropped from it. All matching is
 * lowercase-normalized:
 *  - JSON hello (e.g. `{"device":"MiniPAR","version":"1.1"}`): the `device`
 *    key names the family
 *  - miniPAR line mode: `MiniPAR,1.1,1.04`
 *  - MultispeQ: `MultispeQ Ready`, older firmware `Instrument Ready`
 *  - Ambit: any other `<name> Ready` line, with or without trailing build text
 *    (`NEW AmbitV003 Ready FW:1.1.4-3-g2a76435-dirty`); never trust the name,
 *    only the sentinel, skipped
 *    when a JSON line self-declared an unrecognized device (e.g. CO2Dot):
 *    that must fall through rather than be handed to the AmbitDriver
 */
function classifyHelloReply(reply: string): DeviceIdentity | null {
  const text = reply
    .split("\n")
    .filter((line) => !ESP_IDF_LOG_LINE.test(line))
    .join("\n")
    .trim();
  if (!text) return null;
  const raw = { helloReply: text };

  const jsonHello = parseJsonHello(text);
  if (jsonHello?.family) {
    return {
      family: jsonHello.family,
      name: jsonHello.name,
      firmwareVersion: jsonHello.firmwareVersion,
      raw,
    };
  }

  const csvMatch = /^minipar\s*,\s*(?<version>[^,\s]+)\s*(?:,\s*(?<firmware>[^,\s]+))?/im.exec(
    text,
  );
  if (csvMatch) {
    return {
      family: "minipar",
      name: "MiniPAR",
      firmwareVersion: csvMatch.groups?.firmware ?? csvMatch.groups?.version,
      raw,
    };
  }

  if (/multispeq/i.test(text) || /instrument\s+ready/i.test(text)) {
    return { family: "multispeq", raw };
  }

  // A self-declared unknown device outranks the weak Ready sentinel.
  if (jsonHello) return null;

  // Trailing text after the sentinel is allowed: shipping firmware appends its
  // build to the line (`NEW AmbitV003 Ready FW:1.1.4-3-g2a76435-dirty`), so
  // anchoring "ready" to end-of-line only ever matched the bare-name form.
  const readyMatch = /^(.*?)\s*\bready\b(?:\s.*)?$/im.exec(text);
  if (readyMatch) {
    // The text before "Ready" is the name the unit holds as of its last boot,
    // which says nothing about the device it is registered as, so do not leak it
    // into $device.name.
    // The build after the sentinel is the only version an Ambit states before a reboot;
    // its numeric core is what a calibration's firmware floor compares.
    const [, firmwareBuild, firmwareVersion] = /\bFW:((\d+(?:\.\d+){1,2})\S*)/i.exec(text) ?? [];
    return {
      family: "ambit",
      ...(firmwareVersion ? { firmwareVersion, firmwareBuild } : {}),
      raw,
    };
  }

  return null;
}

/**
 * Whether a hello has been answered, so its wait can end. Boot output can precede the answer in a
 * separate USB read, so a line ending alone completes nothing. The answer arrives in several
 * writes, an Ambit's version last, so a signature counts once its line has ended. A JSON object
 * ends itself.
 */
function isRecognisedHello(buffer: string): boolean {
  const wholeLines = buffer.slice(0, buffer.lastIndexOf("\n") + 1);
  return classifyHelloReply(wholeLines) !== null || parseJsonHello(buffer) !== null;
}

/**
 * Whatever the Ambyte console prints, its prompt follows, so the prompt names the family. The
 * driver's `identity` handshake then reports the MAC, firmware and schedule.
 */
function classifyAmbyteConsole(reply: string): DeviceIdentity | null {
  const isAmbytePrompt = reply.replace(AMBYTE_ESCAPE_SEQUENCE, "").includes(AMBYTE_FRAMING.PROMPT);
  return isAmbytePrompt ? { family: "ambyte", raw: { consoleReply: reply.trim() } } : null;
}

/** First buffered line that parses to an object with a "status" key, if any. */
function parseInfoReply(buffer: string): Record<string, unknown> | null {
  for (const line of buffer.split("\n")) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    try {
      const parsed: unknown = JSON.parse(trimmed);
      if (parsed !== null && typeof parsed === "object" && "status" in parsed) {
        return parsed;
      }
    } catch {
      // not JSON, keep scanning
    }
  }
  return null;
}

/** Families whose unit names no serial in its hello reply but answers INFO with one as `device_id`. */
const INFO_SERIAL_FAMILIES: readonly SensorFamily[] = ["ambit"];

export function canReadSerialOverInfo(family: SensorFamily): boolean {
  return INFO_SERIAL_FAMILIES.includes(family);
}

/** Families whose driver asks the unit for its serial while identifying it, without restarting it. */
const IDENTITY_SERIAL_FAMILIES: readonly SensorFamily[] = ["minipar"];

/** A unit of such a family whose identity carries no serial was asked and did not say. */
export function readsSerialOnIdentify(family: SensorFamily): boolean {
  return IDENTITY_SERIAL_FAMILIES.includes(family);
}

/**
 * Ask the unit on the port for its serial over INFO. Undefined for a family that cannot
 * answer it, or when the unit does not say.
 */
export async function readSerialOverInfo(
  driver: IDeviceDriver,
  family: SensorFamily,
): Promise<string | undefined> {
  if (!canReadSerialOverInfo(family)) return undefined;

  const result = await driver.execute<unknown>(INFO_PROBE.trim());
  if (!result.success || typeof result.data !== "string") return undefined;

  const data = parseInfoReply(result.data)?.data;
  if (data === null || typeof data !== "object" || !("device_id" in data)) return undefined;

  return typeof data.device_id === "string" ? data.device_id : undefined;
}

/**
 * Best-effort getDeviceIdentity() merged over the probe identity. The probe
 * classification stays the family of record: fallback connectors self-report
 * "generic" and must not overwrite a probe-resolved family.
 */
async function enrichIdentity(
  connector: IDeviceDriver,
  probeIdentity: DeviceIdentity,
): Promise<DeviceIdentity> {
  if (!connector.getDeviceIdentity) return probeIdentity;
  try {
    const enriched = await connector.getDeviceIdentity();
    return {
      family: probeIdentity.family,
      name: enriched.name ?? probeIdentity.name,
      deviceId: enriched.deviceId ?? probeIdentity.deviceId,
      firmwareVersion: enriched.firmwareVersion ?? probeIdentity.firmwareVersion,
      firmwareBuild: probeIdentity.firmwareBuild,
      storage: enriched.storage,
      batteryPercent: enriched.batteryPercent ?? probeIdentity.batteryPercent,
      raw: { ...probeIdentity.raw, ...enriched.raw },
    };
  } catch {
    return probeIdentity;
  }
}

/**
 * Probe the transport for a known family (console "hello" signatures, then
 * the generic JSON INFO contract) and hand off to the matching connector.
 * Both probes silent means the raw GenericCommandConnector fallback.
 */
export async function identifyDevice(
  transport: ITransportAdapter,
  options?: IdentifyDeviceOptions,
): Promise<IdentifiedDevice> {
  const log = options?.logger ?? defaultLogger;

  if (options?.assumeFamily) {
    const connector = createConnectorForFamily(options.assumeFamily, options.logger);
    await connector.initialize(transport);
    return {
      family: options.assumeFamily,
      info: { family: options.assumeFamily, raw: {} },
      connector,
    };
  }

  const timeoutMs = options?.probeTimeoutMs ?? DEFAULT_PROBE_TIMEOUT_MS;
  const helloRetries = options?.helloRetries ?? DEFAULT_HELLO_RETRIES;
  const settleMs = options?.settleMs ?? DEFAULT_SETTLE_MS;
  const recogniseAmbyte = options?.recogniseAmbyte ?? false;
  const { settle, probe } = createProbeSession(transport);

  let probeIdentity: DeviceIdentity | undefined;
  let connector: IDeviceDriver | undefined;
  let helloReply = "";

  // Boot output buffered in a USB bridge, or printed after a port-open reset, must
  // not reach the classifier: a stray "ready" in it passes for the Ambit sentinel.
  if (settleMs > 0) {
    const discarded = await settle(settleMs);
    if (discarded) log.debug("identify: discarded startup output", { chars: discarded.length });
  }

  // Probe 1: every known console firmware answers "hello" with a signature.
  for (let attempt = 0; attempt <= helloRetries; attempt++) {
    const reply = await probe(HELLO_PROBE, {
      timeoutMs,
      isComplete: (buffer) =>
        isRecognisedHello(buffer) || (recogniseAmbyte && classifyAmbyteConsole(buffer) !== null),
    });
    if (reply.trim() === "") continue;
    helloReply = reply.trim();
    const classified =
      (recogniseAmbyte ? classifyAmbyteConsole(reply) : null) ?? classifyHelloReply(reply);
    if (classified) {
      log.debug("identify: hello probe matched", { family: classified.family });
      probeIdentity = classified;
      connector = createConnectorForFamily(classified.family, options?.logger);
      break;
    }
    // An unknown device has still identified itself; noise or a wake error has not.
    if (parseJsonHello(reply)) break;
  }

  // Probe 2: the openJII generic JSON contract answers INFO with a status object.
  if (!connector) {
    const reply = await probe(INFO_PROBE, {
      timeoutMs,
      isComplete: (buffer) => parseInfoReply(buffer) !== null,
    });
    const parsed = parseInfoReply(reply);
    if (parsed) {
      const data =
        parsed.data !== null && typeof parsed.data === "object"
          ? (parsed.data as Record<string, unknown>)
          : {};
      const deviceType =
        typeof data.device_type === "string" ? data.device_type.toLowerCase() : data.device_type;
      const family: SensorFamily = isDeclarableFamily(deviceType) ? deviceType : "generic";
      log.debug("identify: INFO probe matched", { family });
      probeIdentity = {
        family,
        name: typeof data.device_name === "string" ? data.device_name : undefined,
        deviceId: typeof data.device_id === "string" ? data.device_id : undefined,
        firmwareVersion:
          typeof data.firmware_version === "string" ? data.firmware_version : undefined,
        raw: data,
      };
      connector = createConnectorForFamily(family, options?.logger);
    }

    // A console that only echoed the hellos shows its prompt after this one.
    const ambyte = !parsed && recogniseAmbyte ? classifyAmbyteConsole(reply) : null;
    if (ambyte) {
      log.debug("identify: Ambyte console prompt matched");
      probeIdentity = ambyte;
      connector = createConnectorForFamily(ambyte.family, options?.logger);
    }
  }

  // Nothing classified: last-resort verbatim connector, keeping any identity
  // an unrecognized device self-declared over hello.
  if (!connector || !probeIdentity) {
    const selfDeclared = parseJsonHello(helloReply);
    log.debug(
      selfDeclared
        ? "identify: unrecognized hello device key, raw connector with self-declared identity"
        : "identify: probes silent, falling back to raw command connector",
    );
    probeIdentity = selfDeclared
      ? {
          family: "generic",
          name: selfDeclared.name,
          firmwareVersion: selfDeclared.firmwareVersion,
          raw: { helloReply },
        }
      : { family: "generic", raw: {} };
    connector = new GenericCommandConnector(undefined, options?.logger);
  }

  // Handoff: initialize() re-registers onDataReceived, replacing the probe listener.
  await connector.initialize(transport);

  const info = await enrichIdentity(connector, probeIdentity);
  // Only use the declared type. Device names are editable, including on generic devices.
  const isDeclaredAmbyte =
    info.family === "generic" &&
    [probeIdentity.raw.device_type, info.raw.device_type, parseJsonHello(helloReply)?.device].some(
      (type) => typeof type === "string" && type.trim().toLowerCase() === "ambyte",
    );
  if (info.family === "ambyte" || isDeclaredAmbyte) info.commandsOnly = true;
  return { family: info.family, info, connector };
}
