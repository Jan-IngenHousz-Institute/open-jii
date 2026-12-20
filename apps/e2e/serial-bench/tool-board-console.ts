// Follows the MultispeQ calibration tool board's firmware at c70858e: the command table in
// Firmware/src/main.cpp, its handlers in Firmware/src/cmd_callbacks.cpp and the line reader in
// Firmware/lib/cmd/cmdArduino.cpp. The board is a Raspberry Pi Pico driving an AS7341.
import type { LedPanel } from "./bench-model.ts";
import type { ReplySegment, SimulatedUnit } from "./serial-bench.ts";

const VERSION = "1.0.0";
/** The build's `__DATE__` and `__TIME__`; the commit's own date and time stand in for them. */
const BUILD_DATE = "Dec 11 2025 16:12:02";

const CHANNELS = 12;
/** `uint8_t msg[MAX_MSG_SIZE]` with 60 bytes, and nothing stops a longer line overrunning it. */
const MAX_LINE_CHARS = 59;
const LED_MAX_MA = 258;
const GAIN_MAX = 10;

/** The AS7341 as setup() leaves it: ATIME 50, ASTEP 200, gain 64x (register 7), its LED enabled at 0 mA. */
const BOOT_ATIME = 50;
const BOOT_ASTEP = 200;
const BOOT_GAIN = 7;

/** One integration step of the AS7341, in milliseconds. */
const STEP_MS = 2.78e-3;
/** The ADC's ceiling, whatever the integration time allows. */
const ADC_MAX = 65_535;

/** The gain register's multiplier: register 0 is half, each step above doubles it. */
const gainMultiplier = (register: number): number => 2 ** (register - 1);

/** C's atoi: the leading number, or zero when there is none. */
function atoi(text: string): number {
  const parsed = Number.parseInt(text, 10);
  return Number.isNaN(parsed) ? 0 : parsed;
}

/** The handler a command name runs, given the line's space-separated tokens, name first. */
type Handler = (args: string[]) => string[];

/** The tool board's serial console, reading the light a MultispeQ's LEDs put on its spectrometer. */
export class ToolBoardConsole implements SimulatedUnit {
  private line = "";
  private atime = BOOT_ATIME;
  private astep = BOOT_ASTEP;
  private gain = BOOT_GAIN;
  private ledEnabled = true;
  private ledCurrentMa = 0;
  private readings: number[] = Array.from({ length: CHANNELS }, () => 0);

  /** What cmd.add() registers; the firmware matches the first token exactly. */
  private readonly handlers = new Map<string, Handler>([
    ["args", () => this.notSimulated("args")],
    ["*IDN?", () => ["CaliTool", `Version ${VERSION}`, `Build date: ${BUILD_DATE}`]],
    ["print", () => this.notSimulated("print")],
    ["measure", () => this.measure()],
    ["get", (args) => this.get(args)],
    ["setled", (args) => this.setLed(args)],
    ["setGain", (args) => this.setGain(args)],
    ["setAstep", (args) => this.setAstep(args)],
    ["setAtime", (args) => this.setAtime(args)],
  ]);

  constructor(
    readonly id: string,
    private readonly panel: LedPanel,
  ) {}

  /** The chip's settings and the board's own LED as they stand. */
  get state() {
    return {
      atime: this.atime,
      astep: this.astep,
      gain: this.gain,
      ledEnabled: this.ledEnabled,
      ledCurrentMa: this.ledCurrentMa,
    };
  }

  /** Raw counts per basic count at the chip's current gain and integration time. */
  get countsPerBasicCount(): number {
    return gainMultiplier(this.gain) * this.integrationMs();
  }

  receive(text: string): ReplySegment[] {
    const output: ReplySegment[] = [];
    for (const c of text) {
      if (c === "\r" || c === "\n") {
        output.push(...this.parse(this.line));
        this.line = "";
      } else if (c === "\b") {
        this.line = this.line.slice(0, -1);
      } else {
        this.line += c;
        if (this.line.length > MAX_LINE_CHARS) {
          this.line = "";
          throw new Error(
            "The simulated tool board does not model a line that overruns its buffer",
          );
        }
      }
    }
    return output;
  }

  /**
   * strtok() collapses runs of spaces and ends the line's text after the first token, which is
   * all an unrecognised command echoes. An empty line leaves no token, and the firmware compares
   * the null pointer it gets instead; on the Pico that reads the boot ROM at address zero, whose
   * first byte is zero, so the line is an unrecognised empty command.
   */
  private parse(line: string): ReplySegment[] {
    const tokens = line.split(" ").filter((token) => token !== "");
    const name = tokens[0] ?? "";
    const handler = this.handlers.get(name);
    if (handler === undefined) {
      const echoed = name === "" ? line : line.slice(0, line.indexOf(name) + name.length);
      return this.println([`CMD not recognized: ${echoed}`]);
    }

    const takesReading = name === "measure";
    return this.println(handler(tokens), takesReading ? this.measureMs() : 0);
  }

  /** `Serial.println()` per line, the first once the command has spent `afterMs` on it. */
  private println(lines: string[], afterMs = 0): ReplySegment[] {
    return lines.map((line, index) => ({
      afterMs: index === 0 ? afterMs : 0,
      text: `${line}\r\n`,
    }));
  }

  private notSimulated(name: string): never {
    throw new Error(`The simulated tool board does not answer "${name}" yet`);
  }

  private integrationMs(): number {
    return (this.atime + 1) * (this.astep + 1) * STEP_MS;
  }

  /** readAllChannels() integrates twice, once for each half of the twelve channels. */
  private measureMs(): number {
    return 2 * this.integrationMs();
  }

  private measure(): string[] {
    const fullScale = Math.min(ADC_MAX, (this.atime + 1) * (this.astep + 1));
    const scale = this.countsPerBasicCount;
    this.readings = Array.from({ length: CHANNELS }, (_, channel) =>
      Math.min(fullScale, Math.max(0, Math.round(this.panel.basicCounts(channel) * scale))),
    );
    return ["OK"];
  }

  private get(args: string[]): string[] {
    if (args.length < 2) {
      return ["Error: Need to provide channel number (0-11)"];
    }

    const channel = atoi(args[1] ?? "") & 0xff;
    if (channel > CHANNELS - 1) {
      return ["Error: Channel number must be between 0 and 11"];
    }
    return [`Channel ${channel} reading: ${this.readings[channel] ?? 0}`];
  }

  /** The bound checked is 258 while the message says 250, as the firmware has it. */
  private setLed(args: string[]): string[] {
    if (args.length < 2) {
      return ["Error: Need to provide LED current in mA (0-100)"];
    }

    const current = atoi(args[1] ?? "") & 0xffff;
    if (current > LED_MAX_MA) {
      return ["Error: LED current must be between 0 and 250 mA"];
    }

    this.ledEnabled = current !== 0;
    this.ledCurrentMa = current;
    return ["OK"];
  }

  private setGain(args: string[]): string[] {
    if (args.length < 2) {
      return ["Error: Need to provide gain value (0-10)"];
    }

    const gain = atoi(args[1] ?? "") & 0xff;
    if (gain > GAIN_MAX) {
      return ["Error: Gain value must be between 0 and 10"];
    }

    this.gain = gain;
    return ["OK"];
  }

  /** A uint16_t can never exceed 65535, so only zero is refused. */
  private setAstep(args: string[]): string[] {
    if (args.length < 2) {
      return ["Error: Need to provide ASTEP value (1-65535)"];
    }

    const astep = atoi(args[1] ?? "") & 0xffff;
    if (astep < 1) {
      return ["Error: ASTEP value must be between 1 and 65535"];
    }

    this.astep = astep;
    return ["OK"];
  }

  /** The value is narrowed to a uint8_t before the check, so 300 is taken as 44. */
  private setAtime(args: string[]): string[] {
    if (args.length < 2) {
      return ["Error: Need to provide ATIME value (1-255)"];
    }

    const atime = atoi(args[1] ?? "") & 0xff;
    if (atime < 1) {
      return ["Error: ATIME value must be between 1 and 255"];
    }

    this.atime = atime;
    return ["OK"];
  }
}
