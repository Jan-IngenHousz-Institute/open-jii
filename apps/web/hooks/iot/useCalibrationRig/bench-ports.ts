/**
 * Scripted serial ports for the auxiliary instruments of a calibration bench, written against
 * the real instrument classes so a test drives the identity probe rather than a stub of it.
 */
import type { IReopenableTransportAdapter, SerialPortSettings } from "@repo/iot";
import {
  DECLARED_LINE_ENDINGS,
  GENERIC_SERIAL_DEFAULTS,
  KIPRIM_COMMANDS,
  KiprimDcSource,
  MICROPYTHON_COMMANDS,
  MINIPAR_COMMANDS,
  MINIPAR_SERIAL_PROTOCOL,
  MicroPythonParReference,
  MiniParReference,
} from "@repo/iot";

export interface FakePort {
  /** The port as it was last opened. */
  transport: IReopenableTransportAdapter;
  /** Every payload written to the port, in order, across every time it was opened. */
  sent: string[];
  /** Each time the port was opened: its settings and what was written while it stayed open. */
  openings: { settings: SerialPortSettings; sent: string[] }[];
  /** How many times the port was handed back, which a closed port alone does not show. */
  disconnects: number;
  /** Payloads written after the port was handed back, which the real adapter refuses. */
  refused: string[];
  emitStatus(connected: boolean): void;
  /** From here on every write fails, as on a port whose cable is out. The browser says so later. */
  loseWrites(): void;
}

// Read off the instruments so a port cannot answer an identity the registry no longer probes for.
const SUPPLY_IDENTITY = new KiprimDcSource().identityToken;
const REFERENCE_BANNER = `${new MicroPythonParReference().identityToken}; CTRL-B to exit`;

const PROMPT = ">>> ";

/** What the board prints as it soft-reboots out of raw mode. */
const REBOOT_BANNER = `MPY: soft reboot\r\nMicroPython v1.24.0 on 2024-10-25; Raspberry Pi Pico with RP2040\r\n${PROMPT}`;

const SYNTAX_ERROR = `Traceback (most recent call last):\r\n  File "<stdin>", line 1\r\nSyntaxError: invalid syntax\r\n${PROMPT}`;

const NO_VALUE_LEFT = "NameError: name 'getPAR' isn't defined";

/**
 * The concrete adapters keep one data callback and replace it, so a fake holding several would
 * flatter them. A reopen closes the port and hands back a new adapter on the same port, as the
 * web serial adapter does.
 */
function scriptedPort(
  answer: (payload: string, settings: SerialPortSettings) => string | undefined,
): FakePort {
  const sent: string[] = [];
  const refused: string[] = [];
  const openings: FakePort["openings"] = [];
  let disconnects = 0;
  let isLost = false;
  let current: { transport: IReopenableTransportAdapter; emitStatus(connected: boolean): void };

  function open(settings: SerialPortSettings): IReopenableTransportAdapter {
    const opening: FakePort["openings"][number] = { settings, sent: [] };
    openings.push(opening);
    let receive: ((data: string) => void) | undefined;
    let notifyStatus: ((connected: boolean, error?: Error) => void) | undefined;
    let connected = true;
    // Distinct from `connected`: a port that reports itself gone still has a working writer;
    // only handing the port back releases it, as the real adapter does.
    let closed = false;

    const transport: IReopenableTransportAdapter = {
      isConnected: () => connected,
      send: (data) => {
        if (closed) {
          refused.push(data);
          const reason = isLost ? "The device has been lost." : "Writer not initialized";
          return Promise.reject(new Error(reason));
        }
        if (isLost) {
          return Promise.reject(new Error("The device has been lost."));
        }
        sent.push(data);
        opening.sent.push(data);
        const reply = answer(data, settings);
        if (reply !== undefined) {
          receive?.(reply);
        }
        return Promise.resolve();
      },
      onDataReceived: (callback) => {
        receive = callback;
      },
      onStatusChanged: (callback) => {
        notifyStatus = callback;
      },
      disconnect: () => {
        connected = false;
        closed = true;
        disconnects += 1;
        // The real adapter reports its own close through the callback a pulled cable uses.
        notifyStatus?.(false);
        return Promise.resolve();
      },
      reopen: async (next) => {
        if (!closed) {
          await transport.disconnect();
        }
        return open(next);
      },
    };

    current = {
      transport,
      emitStatus: (isConnected) => {
        connected = isConnected;
        notifyStatus?.(isConnected);
      },
    };
    return transport;
  }

  open(GENERIC_SERIAL_DEFAULTS);

  return {
    get transport() {
      return current.transport;
    },
    sent,
    openings,
    refused,
    get disconnects() {
      return disconnects;
    },
    emitStatus: (isConnected) => current.emitStatus(isConnected),
    loseWrites: () => {
      isLost = true;
    },
  };
}

/** Names itself once and acknowledges nothing else, as the supply's firmware does. */
export function supplyPort(): FakePort {
  return scriptedPort((payload) =>
    payload === KIPRIM_COMMANDS.IDENTIFY ? `${SUPPLY_IDENTITY},dc-source,1.0\r\n` : undefined,
  );
}

/** A prompt handing out `values` one read at a time; a read past the end answers with an error line. */
export function referencePort(values: number[]): FakePort {
  const remaining = [...values];

  return scriptedPort((payload) => {
    if (payload === MICROPYTHON_COMMANDS.ENTER_RAW) {
      return `${REFERENCE_BANNER}\r\n>`;
    }

    if (payload === MICROPYTHON_COMMANDS.LEAVE_RAW_AND_REBOOT) {
      return REBOOT_BANNER;
    }

    if (payload === MICROPYTHON_COMMANDS.GET_PAR) {
      const value = remaining.shift();
      return `${payload}\r\n${value ?? NO_VALUE_LEFT}\r\n${PROMPT}`;
    }

    // A prompt errors on the supply's query, so that probe fails on the first line rather than waiting out its timeout.
    return SYNTAX_ERROR;
  });
}

/** One fixed line for anything written: a port on the bench belonging to neither instrument. */
export function unknownPort(banner: string): FakePort {
  return scriptedPort(() => `${banner}\r\n`);
}

/** The serial a MiniPAR reference port reports unless a test names another. */
export const REFERENCE_MAC = "A4:CF:12:6B:3E:02";

/** The envelope the firmware answers a JSON `hello` with, its header carrying the eFuse MAC. */
function serialEnvelope(mac: string): string {
  return `{"device_name":"MiniPAR","device_version":"1.1","device_id":"${mac}","device_battery":"NaN","device_firmware":1.05,"sample":[{"protocol_id":"NaN","set":[{"device":"MiniPAR","version":"1.1"}]}]}7A1E3AA1`;
}

/**
 * A MiniPAR reference console: `hello` names the model and firmware, `get_name` the name
 * stored on the unit, a JSON `hello` its MAC, and any other line is refused, as the firmware
 * refuses an unknown command. A unit given no MAC refuses the JSON `hello` too.
 */
export function miniParReferencePort(
  storedName: string,
  mac: string | null = REFERENCE_MAC,
): FakePort {
  const hello = `${new MiniParReference().identityToken},1.1,1.05`;
  const serialRequest = JSON.stringify(MINIPAR_SERIAL_PROTOCOL);
  let pending = "";

  function answer(line: string): string {
    if (line === MINIPAR_COMMANDS.HELLO) return `${hello}\r\n`;
    if (line === MINIPAR_COMMANDS.GET_NAME) return `${storedName}\r\n`;
    if (line === serialRequest && mac !== null) return `${serialEnvelope(mac)}\n`;
    return "error:unknown_command\r\n";
  }

  return scriptedPort((payload) => {
    pending += payload;
    const answers: string[] = [];

    let newline = pending.indexOf("\n");
    while (newline >= 0) {
      answers.push(answer(pending.slice(0, newline).trim()));
      pending = pending.slice(newline + 1);
      newline = pending.indexOf("\n");
    }

    return answers.length > 0 ? answers.join("") : undefined;
  });
}

/** What a lab declares for {@link declaredPort}: the identity exchange and the port settings. */
interface DeclaredPortIdentity {
  identityCommand: string;
  identityText: string;
  baudRate: number;
  lineEnding: keyof typeof DECLARED_LINE_ENDINGS;
}

/**
 * An instrument the bench does not know, which names itself only at its own baud rate, to a whole
 * identity line framed by its own line ending. At any other rate it answers an error line, so the
 * built-in probes give up on it at once. Their bytes still reach its input, garbled on a real
 * instrument, so the raw-REPL byte the last probe sends without a line ending leaves a partial line.
 */
export function declaredPort(identity: DeclaredPortIdentity): FakePort {
  const ending = DECLARED_LINE_ENDINGS[identity.lineEnding];
  let pending = "";

  return scriptedPort((payload, settings) => {
    pending += payload;
    const lines = pending.split(ending);
    pending = lines.pop() ?? "";

    if (settings.baudRate !== identity.baudRate) {
      return "ERR\r\n";
    }

    const isAskedToIdentify = lines.includes(identity.identityCommand);
    return isAskedToIdentify ? `${identity.identityText},SN0001,1.0\r\n` : undefined;
  });
}
