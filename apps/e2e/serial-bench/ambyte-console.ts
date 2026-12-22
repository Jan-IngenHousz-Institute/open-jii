// Follows the Ambyte firmware at 1a7d35d (v2.10.0-2): the console it registers in
// components/CLI/CLI.c, `identity` in components/CLI/cli_identity.c, `rtc` in CLI.c, and the
// framed service in components/usb_service (svc_session.c, svc_wire.c, svc_protocol.c and the
// pre-editor frame filter in svc_usb.c), against the contract in docs/usb-maintenance.md.
//
// It models a unit whose console is already up when the port opens, so it says nothing until
// written to. The ESP-IDF pieces the firmware repo does not hold are placeholders: linenoise in
// dumb mode, because the host never answers its terminal probe; stdin turning CR into LF, so a
// CRLF line is a command and then an empty line; and stdout turning LF into CRLF, so a handler's
// "\r\n" leaves as "\r\r\n" and a library's "\n" as "\r\n".
//
// Shaped like the bench's SimulatedUnit; it implements that interface once serial-bench.ts is on
// this branch's base.

/** A piece of a reply, which the unit prints once it has spent `afterMs` producing it. */
export interface ReplySegment {
  afterMs: number;
  text: string;
}

const PROMPT = "ambyte> ";
/** A release build's `esp_app_get_description()->version`; placeholder for the tag's value. */
const FIRMWARE_VERSION = "2.10.0";
const CONTRACT = 1;
const FAILURE_MARK = "Command returned non-zero error code: 0x1 (ERROR)\r\n";
const UNRECOGNIZED = "Unrecognized command\r\n";

/** The capabilities `identity` advertises at 1a7d35d. */
const CAPABILITIES = [
  "identity",
  "cfg.get",
  "cfg.set",
  "reboot",
  "schedule.status",
  "schedule.release",
  "schedule.begin",
  "schedule.put",
  "schedule.commit",
  "schedule.abort",
  "svc",
  "sensors",
];

/** svc.version's actions on a production image with the sensor provider. */
const SERVICE_ACTIONS = [
  "svc.version",
  "svc.bind",
  "svc.result",
  "svc.stats",
  "schedule.begin",
  "p",
  "schedule.commit",
  "svc.abort",
  "svc.wifi.join",
  "svc.wifi.status",
  "svc.exit",
  "svc.active",
  "svc.sensors",
  "svc.sensors.read",
];

/** Service actions the firmware answers that this console does not simulate yet. */
const UNSIMULATED_ACTIONS = new Set([
  "svc.result",
  "svc.stats",
  "schedule.begin",
  "p",
  "schedule.commit",
  "svc.abort",
  "svc.wifi.join",
  "svc.wifi.status",
  "svc.sensors",
  "svc.sensors.read",
]);

/** Console commands CLI.c registers that this console does not simulate yet. */
const UNSIMULATED_COMMANDS = new Set([
  "cfg",
  "reboot",
  "schedule",
  "status",
  "sensors",
  "wifi_join",
  "wifi_reset",
  "selftest",
  "uart_status",
]);

const SVC_LINE_MAX = 248;
const SVC_FRAME_SHAPE = /^([0-9a-f]{8}) (.*)\*([0-9a-f]{8})$/;

/** svc_wire.c's svc_crc32(): IEEE CRC-32, bit by bit. */
function crc32(text: string): number {
  let crc = 0xffffffff;
  for (const byte of new TextEncoder().encode(text)) {
    crc ^= byte;
    for (let bit = 0; bit < 8; bit++) {
      crc = (crc >>> 1) ^ (0xedb88320 & -(crc & 1));
    }
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function hex(value: number, digits: number): string {
  return value.toString(16).padStart(digits, "0");
}

/** svc_frame(): `%08lx %s`, then `*%08lx\n` over everything before the star. */
function frame(correlation: number, json: string): string {
  const prefix = `${hex(correlation, 8)} ${json}`;
  return `${prefix}*${hex(crc32(prefix), 8)}\n`;
}

/** Which console the unit's image has: today's, one before the service, or one before identity. */
export type AmbyteImage = "current" | "pre-service" | "pre-identity";

export interface AmbyteTruth {
  /** The Wi-Fi station MAC, uppercase and colon separated. */
  mac: string;
  /** The service store instance, 16 lowercase hex digits. */
  store: string;
  /** UTC epoch seconds the RTC holds when the port opens. */
  rtcEpoch: number;
}

export interface AmbyteConsoleOptions {
  image?: AmbyteImage;
  /** An RTC chip that does not answer: every set fails with this ESP error name. */
  rtcFault?: string;
}

interface ServiceState {
  line: string;
  /** Dropping bytes until LF after a rejected line, as svc_rx_byte() does. */
  isDraining: boolean;
  boundStore: string | null;
}

/** An Ambyte gateway's USB-Serial-JTAG console and its framed service. */
export class AmbyteConsole {
  private rx = "";
  private readonly image: AmbyteImage;
  private readonly rtcFault: string | undefined;
  /** RTC seconds minus host seconds, so the clock runs while the bench does. */
  private rtcOffset: number;
  private readonly bootedAt = Date.now();
  private service: ServiceState | null = null;

  constructor(
    readonly id: string,
    private readonly truth: AmbyteTruth,
    options: AmbyteConsoleOptions = {},
  ) {
    this.image = options.image ?? "current";
    this.rtcFault = options.rtcFault;
    this.rtcOffset = truth.rtcEpoch - this.hostSeconds();
  }

  /** What the unit holds now. */
  get stored() {
    return { rtcEpoch: this.rtcEpoch(), isInService: this.service !== null };
  }

  receive(text: string): ReplySegment[] {
    const output: ReplySegment[] = [];
    for (const c of text) {
      output.push(...(this.service ? this.serviceByte(this.service, c) : this.consoleByte(c)));
    }
    return output;
  }

  private hostSeconds(): number {
    return Math.floor(Date.now() / 1000);
  }

  private rtcEpoch(): number {
    return this.hostSeconds() + this.rtcOffset;
  }

  private consoleByte(c: string): ReplySegment[] {
    if (c !== "\r" && c !== "\n") {
      this.rx += c;
      return [];
    }

    const line = this.rx;
    this.rx = "";
    if (this.image !== "pre-identity" && this.isServiceFrame(line)) {
      // svc_usb.c withholds a frame from the editor and prints its notice; the REPL reprompts.
      return [now(`\r\n${this.notice("mode_required")}${PROMPT}`)];
    }
    const reply = this.run(line);
    // The REPL prompts again once the handler returns; `svc` returns only when the service exits.
    return [now(`${line}\r\n${reply}${this.service ? "" : PROMPT}`)];
  }

  /** A whole frame with a valid CRC, which the pre-editor filter keeps out of the console. */
  private isServiceFrame(line: string): boolean {
    const match = SVC_FRAME_SHAPE.exec(line);
    return match !== null && crc32(line.slice(0, -9)) === Number.parseInt(match[3], 16);
  }

  /** esp_console_run(): the registered handler's output, or the console's own answer. */
  private run(line: string): string {
    const argv = line.trim().split(/\s+/).filter(Boolean);
    if (argv.length === 0) return "";

    const [command] = argv;

    if (command === "identity" && this.image !== "pre-identity") return this.identity(argv);
    if (command === "rtc") return this.rtc(argv);
    if (command === "svc" && this.image === "current") return this.enterService(argv);
    if (UNSIMULATED_COMMANDS.has(command)) {
      throw new Error(`The simulated Ambyte does not answer "${command}" yet`);
    }
    return UNRECOGNIZED;
  }

  private identity(argv: string[]): string {
    if (argv.length !== 1) return `Usage: identity\r\r\n${FAILURE_MARK}`;

    const capabilities =
      this.image === "current" ? CAPABILITIES : CAPABILITIES.filter((c) => c !== "svc");
    const json = JSON.stringify({
      mac: this.truth.mac,
      thing_name: `ambyte_${this.truth.mac}`,
      fw: FIRMWARE_VERSION,
      contract: CONTRACT,
      schedule: { source: "NONE", sha256: null, workbookVersionId: null, script_version: null },
      capabilities,
    });
    const uptimeMs = Date.now() - this.bootedAt;
    const budget = `I (${uptimeMs}) identity: budget internal_free=81234 internal_largest=40960 internal_min=70000 cli_stack_min=4096\r\n`;
    return `\r\r\n${json}\r\r\n${budget}`;
  }

  /** cli_cmd_rtc(): read, set from epoch seconds, or set from a UTC date and time. */
  private rtc(argv: string[]): string {
    if (argv.length === 1) return this.printRtc();
    if (argv[1] !== "set") {
      return `Usage: rtc | rtc set <epoch> | rtc set <YYYY-MM-DD> <HH:MM:SS>  (UTC)\r\r\n${FAILURE_MARK}`;
    }

    const epoch = this.requestedEpoch(argv);
    if (typeof epoch === "string") return `${epoch}\r\r\n${FAILURE_MARK}`;
    if (this.rtcFault !== undefined) {
      return `rtc set failed: ${this.rtcFault}\r\r\n${FAILURE_MARK}`;
    }

    this.rtcOffset = epoch - this.hostSeconds();
    return `RTC set; ${this.printRtc()}`;
  }

  /** The epoch an `rtc set` asks for, or the line the firmware refuses it with. */
  private requestedEpoch(argv: string[]): number | string {
    const [, , first = "", second = ""] = argv;
    if (argv.length === 3) {
      return /^\d+$/.test(first) ? Number.parseInt(first, 10) : `rtc set: invalid epoch '${first}'`;
    }
    if (argv.length !== 4) {
      return "Usage: rtc set <epoch> | rtc set <YYYY-MM-DD> <HH:MM:SS>  (UTC)";
    }

    const date = /^(\d+)-(\d+)-(\d+)$/.exec(first);
    const isTime = /^\d+:\d+(?::\d+)?$/.test(second);
    if (!date || !isTime) return "rtc set: bad date/time; expected <YYYY-MM-DD> <HH:MM:SS>";

    const [y, mo, d] = date.slice(1).map(Number);
    const [h, mi, s = 0] = second.split(":").map(Number);
    const isInRange =
      y >= 2000 &&
      y <= 2099 &&
      mo >= 1 &&
      mo <= 12 &&
      d >= 1 &&
      d <= 31 &&
      h <= 23 &&
      mi <= 59 &&
      s <= 59;
    if (!isInRange) return "rtc set: value out of range";
    return Date.UTC(y, mo - 1, d, h, mi, s) / 1000;
  }

  /** cli_print_rtc(): UTC by contract. */
  private printRtc(): string {
    const epoch = this.rtcEpoch();
    const utc = new Date(epoch * 1000).toISOString().slice(0, 19).replace("T", " ");
    return `RTC: ${utc} (${epoch})\r\r\n`;
  }

  /** usb_service_command(): the echo has ended its line, then the correlation-zero ready frame. */
  private enterService(argv: string[]): string {
    if (argv.length !== 1) return `Usage: svc\r\r\n${FAILURE_MARK}`;

    this.service = { line: "", isDraining: false, boundStore: null };
    return frame(0, `{"ok":true,"store":"${this.truth.store}","service":1,"state":"ready"}`);
  }

  private notice(reason: string): string {
    return frame(0, `{"ok":false,"store":"${this.truth.store}","reason":"${reason}"}`);
  }

  /** svc_rx_byte(): build one line, reject what is not a frame, dispatch what is. */
  private serviceByte(state: ServiceState, c: string): ReplySegment[] {
    if (state.isDraining) {
      if (c === "\n") state.isDraining = false;
      return [];
    }

    const code = c.charCodeAt(0);
    const isTooLong =
      state.line.length === SVC_LINE_MAX || (state.line.length === SVC_LINE_MAX - 1 && c !== "\n");
    const isBadByte = code === 0 || c === "\r" || (c !== "\n" && (code < 0x20 || code > 0x7e));
    if (isTooLong || isBadByte) {
      state.line = "";
      state.isDraining = c !== "\n";
      return [now(this.notice(isTooLong ? "line_too_long" : "bad_frame"))];
    }
    if (c !== "\n") {
      state.line += c;
      return [];
    }

    const line = state.line;
    state.line = "";
    const match = SVC_FRAME_SHAPE.exec(line);
    if (line.length < 18 || !match) return [now(this.notice("bad_frame"))];

    const [, id = "", body = "", crc = ""] = match;
    if (crc32(line.slice(0, -9)) !== Number.parseInt(crc, 16)) {
      return [now(this.notice("bad_crc"))];
    }
    const correlation = Number.parseInt(id, 16);
    if (correlation === 0) return [now(this.notice("bad_frame"))];

    return [now(this.dispatch(state, correlation, body))];
  }

  /** svc_protocol_dispatch() for the actions this console answers. */
  private dispatch(state: ServiceState, correlation: number, body: string): string {
    const args = body.split(" ").filter(Boolean);
    const [action = ""] = args;
    const store = this.truth.store;
    const reply = (fields: string) => frame(correlation, `{"ok":true,"store":"${store}"${fields}}`);
    const refuse = (reason: string) =>
      frame(correlation, `{"ok":false,"store":"${store}","reason":"${reason}"}`);

    if (action === "svc.version") {
      if (args.length !== 1) return refuse("invalid_args");
      const actions = SERVICE_ACTIONS.map((name) => `"${name}"`).join(",");
      return reply(
        `,"service":1,"actions":[${actions}],"max_line":248,"chunk":144,"result_slots":8,"highest_id":"0000000000000000"`,
      );
    }

    if (action === "svc.bind") {
      const [, requested = ""] = args;
      const isInstance = /^[0-9a-f]{16}$/.test(requested) && requested !== "0".repeat(16);
      if (args.length !== 2 || !isInstance) return refuse("invalid_args");
      state.boundStore = null;
      if (requested !== store) return refuse("store_changed");
      state.boundStore = requested;
      return reply(`,"state":"bound"`);
    }

    if (action === "svc.exit") {
      if (args.length !== 1) return refuse("invalid_args");
      this.service = null;
      return `${reply(`,"state":"exit"`)}${PROMPT}`;
    }

    if (action === "svc.active") {
      if (args.length !== 1) return refuse("invalid_args");
      return reply(`,"active":null`);
    }

    if (UNSIMULATED_ACTIONS.has(action)) {
      throw new Error(`The simulated Ambyte does not answer "${action}" yet`);
    }
    return refuse(args.length === 0 ? "invalid_args" : "unsupported");
  }
}

function now(text: string): ReplySegment {
  return { afterMs: 0, text };
}
