import type { BenchFlashFamily } from "@/util/firmware-family";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { SerialPort } from "@repo/iot/transport/web";

import { WebSerialAccess } from "./web-serial-access";
import type { PortFailure } from "./web-serial-access";

const PROMPT = "ambyte> ";
const consoleReply = (reply: string) => `\r\n${reply}\r\n${PROMPT}`;

const identityReply = (more: object = {}) =>
  consoleReply(
    JSON.stringify({
      mac: "94:A9:90:1C:2B:3D",
      thing_name: "ambyte_bench_1",
      fw: "2.25.1",
      contract: 1,
      schedule: { source: "NONE", sha256: null, workbookVersionId: null, script_version: null },
      capabilities: ["identity"],
      ...more,
    }),
  );

/** Where the serial line drops what the unit prints next and the browser reports a read error. */
const LOST = "\u0000lost\u0000";

interface UnitOnPort {
  /** What the unit prints for a line it is sent. */
  answer?: (line: string) => string;
  /** When its log starts after the port opens; never for a unit still in its downloader. */
  logAtMs?: number;
  /** When its console takes a line. */
  consoleAtMs?: number;
  /** When its cable is pulled. */
  goneAtMs?: number;
}

/** A unit on a port, starting as told from the moment the port opens. */
function unitOnPort({ answer = () => "", logAtMs, consoleAtMs = 0, goneAtMs }: UnitOnPort) {
  const count = { opens: 0, closes: 0 };

  const port: SerialPort = {
    readable: null,
    writable: null,
    open: () => {
      count.opens += 1;
      const openedAt = Date.now();
      const isGone = () => goneAtMs !== undefined && Date.now() - openedAt >= goneAtMs;

      const openStream = () => {
        const toPage = new TransformStream<Uint8Array, Uint8Array>();
        port.readable = toPage.readable;
        return toPage.writable.getWriter();
      };
      let unit = openStream();

      const print = async (text: string) => {
        const [first, ...rest] = text.split(LOST);
        if (first !== "") await unit.write(new TextEncoder().encode(first));

        for (const afterLoss of rest) {
          const failed = unit;
          unit = openStream();
          await failed.abort(new Error("A framing error has been detected."));
          await unit.write(new TextEncoder().encode(afterLoss));
        }
      };

      if (logAtMs !== undefined) {
        setTimeout(() => void print("I (312) boot: ESP-IDF\r\n"), logAtMs);
      }
      if (goneAtMs !== undefined) {
        setTimeout(() => {
          port.readable = null;
          void unit.abort(new Error("The device has been lost.")).catch(() => undefined);
        }, goneAtMs);
      }

      port.writable = new WritableStream<Uint8Array>({
        write: (chunk) => {
          if (isGone()) {
            throw new Error("The device has been lost.");
          }

          const isListening = Date.now() - openedAt >= consoleAtMs;
          if (isListening) {
            void print(answer(new TextDecoder().decode(chunk).trim()));
          }
        },
      });
      return Promise.resolve();
    },
    close: () => {
      count.closes += 1;
      return Promise.resolve();
    },
    getInfo: () => ({ usbVendorId: 0x303a, usbProductId: 0x1001 }),
    setSignals: () => Promise.resolve(),
    addEventListener: () => undefined,
    removeEventListener: () => undefined,
  };

  return { port, count };
}

/** An Ambyte's console, which shows its prompt for a bare line. */
const ambyteConsole = (identity: string) => (line: string) =>
  line === "identity" ? identity : line === "" ? consoleReply("") : "";

/**
 * What the page reads from the port, with the time it took and what a lost unit had printed, the
 * waits passed at once.
 */
async function read(family: BenchFlashFamily, port: SerialPort) {
  const startedAt = Date.now();
  const lost: string[] = [];
  const settled = new WebSerialAccess(family)
    .read(port, { onLost: (printed) => lost.push(printed) })
    .then((reply) => ({ reply, lost, seconds: (Date.now() - startedAt) / 1000 }));
  await vi.advanceTimersByTimeAsync(120_000);

  return settled;
}

async function readUnit(family: BenchFlashFamily, answer: (line: string) => string) {
  const { reply } = await read(family, unitOnPort({ answer }).port);
  return reply;
}

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  vi.useRealTimers();
});

describe("WebSerialAccess", () => {
  const greeting = (hello: string) => (line: string) =>
    line === "hello" ? hello : "error:unknown_command\r\n";

  it("reads the whole version an Ambit printed, so a developer build is not its release", async () => {
    const reply = await readUnit(
      "ambit",
      greeting("NEW AmbitV003 Ready FW:1.4.0-2-gabc123-dirty\r\n"),
    );

    expect(reply?.version).toBe("1.4.0-2-gabc123-dirty");
  });

  it("reads the version a MiniPAR names in its hello", async () => {
    const reply = await readUnit("minipar", greeting("MiniPAR,1.1,1.7.1\r\n"));

    expect(reply?.version).toBe("1.7.1");
  });

  it.each([
    ["ambit", "minipar", greeting("MiniPAR,1.1,1.7.1\r\n")],
    ["minipar", "ambit", greeting("NEW AmbitV003 Ready FW:1.4.0\r\n")],
    ["ambit", "multispeq", greeting("MultispeQ Ready\r\n")],
    ["minipar", "ambyte", (line: string) => (line === "hello" ? consoleReply("") : "")],
  ] as const)("asked as a %s, names a unit's own family, %s", async (family, own, answer) => {
    const reply = await readUnit(family, answer);

    expect(reply).toMatchObject({ otherFamily: own });
    expect(reply?.version).toBeUndefined();
  });

  it.each([
    ["says nothing", () => ""],
    ["names a family the platform does not know", greeting('{"device":"CO2Dot","version":"2"}\n')],
  ])("names no other family for a unit that %s", async (_case, answer) => {
    const reply = await readUnit("ambit", answer);

    expect(reply).toBeDefined();
    expect(reply?.otherFamily).toBeUndefined();
  });

  it.each([
    ["Failed to open serial port.", "portInUse"],
    ["The device has been lost.", "openFailed"],
  ] as const)("says why a port did not open: %s", async (message, failure) => {
    const { port } = unitOnPort({});
    port.open = () => Promise.reject(new Error(message));
    const failures: PortFailure[] = [];

    const reading = new WebSerialAccess("ambit").read(port, {
      onNotOpened: (reason) => failures.push(reason),
    });

    expect(await reading).toBeUndefined();
    expect(failures).toEqual([failure]);
  });

  it("closes the port the moment nobody wants the answer any more, and opens none after", async () => {
    const { port, count } = unitOnPort({});
    const access = new WebSerialAccess("ambyte");
    const unwanted = new AbortController();

    const reading = access.read(port, { signal: unwanted.signal });
    await vi.advanceTimersByTimeAsync(3_000);
    expect(count).toEqual({ opens: 1, closes: 0 });
    unwanted.abort();
    await vi.advanceTimersByTimeAsync(100);
    expect(count).toEqual({ opens: 1, closes: 1 });

    await vi.advanceTimersByTimeAsync(120_000);
    expect(await reading).toBeUndefined();
    expect(await access.read(port, { signal: unwanted.signal })).toBeUndefined();
    expect(count.opens).toBe(1);
  });

  describe("asked only for a unit's family", () => {
    async function askFamily(port: SerialPort) {
      const startedAt = Date.now();
      const asked = WebSerialAccess.askFamily(port).then((hello) => ({
        hello,
        seconds: (Date.now() - startedAt) / 1000,
      }));
      await vi.advanceTimersByTimeAsync(60_000);
      return asked;
    }

    it("has it from the hello, and closes the port", async () => {
      const { port, count } = unitOnPort({ answer: greeting("MiniPAR,1.1,1.7.1\r\n") });

      const { hello } = await askFamily(port);

      expect(hello).toEqual({ kind: "asked", family: "minipar" });
      expect(count).toEqual({ opens: 1, closes: 1 });
    });

    it("gives a blank unit up within six seconds", async () => {
      const { hello, seconds } = await askFamily(unitOnPort({}).port);

      expect(hello).toEqual({ kind: "asked" });
      expect(seconds).toBeLessThan(6);
    });

    it("takes no line of a starting Ambyte's log for another family's hello", async () => {
      const cutLine = "layer ready (internal store)\r\n";
      const { port } = unitOnPort({ logAtMs: 1_000, answer: () => cutLine });

      const { hello } = await askFamily(port);

      expect(hello).toEqual({ kind: "asked" });
    });

    it.each([
      ["Failed to open serial port.", "portInUse"],
      ["The device has been lost.", "openFailed"],
    ])("says why the port did not open: %s", async (message, reason) => {
      const { port } = unitOnPort({});
      port.open = () => Promise.reject(new Error(message));

      expect((await askFamily(port)).hello).toEqual({ kind: "notOpened", reason });
    });
  });

  it("asks an Ambit for its MAC, which older firmware does not say", async () => {
    const hello = "NEW AmbitV003 Ready FW:1.4.0\r\n";
    const info = JSON.stringify({ status: "success", data: { device_id: "34:85:18:AB:CD:EF" } });
    const answersInfo = (line: string) =>
      line === '{"command":"INFO"}' ? `${info}\n` : greeting(hello)(line);

    expect(await readUnit("ambit", answersInfo)).toMatchObject({ serial: "34:85:18:AB:CD:EF" });
    expect((await readUnit("ambit", greeting(hello)))?.serial).toBeUndefined();
  });

  it.each(["minipar", "ambit"] as const)(
    "takes a %s whose port went while it was asked for gone, and keeps what it had printed",
    async (family) => {
      const { port } = unitOnPort({ logAtMs: 1_000, goneAtMs: 2_000 });

      const { reply, lost } = await read(family, port);

      expect(reply).toBeUndefined();
      expect(lost).toEqual(["I (312) boot: ESP-IDF"]);
    },
  );
});

describe("WebSerialAccess on an Ambyte", () => {
  it("holds the formats the firmware declares, or that it declares none", async () => {
    const formats = { readable: [1], written: 1, fallback: 1 };
    expect(
      await readUnit("ambyte", ambyteConsole(identityReply({ storage: formats }))),
    ).toMatchObject({
      version: "2.25.1",
      serial: "94:A9:90:1C:2B:3D",
      storage: { kind: "declared", formats },
    });

    const silentOnFormats = await readUnit("ambyte", ambyteConsole(identityReply()));
    expect(silentOnFormats?.storage).toEqual({ kind: "declared", formats: null });
  });

  it("takes firmware from before the identity command for one that declares none", async () => {
    const reply = await readUnit("ambyte", ambyteConsole(consoleReply("Unrecognized command")));

    expect(reply).toMatchObject({ storage: { kind: "declared", formats: null } });
  });

  it("names a MiniPAR on an Ambyte's port, instead of waiting for an Ambyte to start", async () => {
    const { port } = unitOnPort({
      answer: (line) => (line === "hello" ? "MiniPAR,1.1,1.7.1\r\n" : "error:unknown_command\r\n"),
    });

    const { reply, seconds } = await read("ambyte", port);

    expect(reply).toMatchObject({ otherFamily: "minipar", storage: { kind: "unknown" } });
    expect(seconds).toBeLessThan(12);
  });

  it("takes no line of its own log, cut short, for another family's hello", async () => {
    const { port } = unitOnPort({
      logAtMs: 3_000,
      answer: () => "layer ready (internal store)\r\n",
    });

    const { reply } = await read("ambyte", port);

    expect(reply?.otherFamily).toBeUndefined();
  });

  it("knows nothing of a unit that printed no prompt, and keeps what it did print", async () => {
    const reply = await readUnit("ambyte", () => "I (9000) sd_card: recovering\r\n");

    expect(reply?.storage).toEqual({ kind: "unknown" });
    expect(reply?.printed).toContain("sd_card: recovering");
  });

  it.each([
    ["a storage manifest it cannot read", identityReply({ storage: { readable: [], written: 2 } })],
    ["an identity that failed", consoleReply("Command returned non-zero error code: 0x1 (ERROR)")],
    [
      "an identity the line lost part of, though it reads",
      identityReply({ fw: "FW" }).replace("FW", `2.2${LOST}.1`),
    ],
  ])("knows nothing of a unit that answered with %s", async (_name, identity) => {
    const reply = await readUnit("ambyte", ambyteConsole(identity));

    expect(reply?.storage).toEqual({ kind: "unknown" });
    expect(reply?.version).toBeUndefined();
  });

  it("takes a unit whose boot ROM read an erased header for a blank one", async () => {
    const erased = "ESP-ROM:esp32s3-20210327\r\ninvalid header: 0xffffffff\r\n";
    expect((await readUnit("ambyte", () => erased))?.storage).toEqual({ kind: "blank" });

    const other = "invalid header: 0x20746f6e\r\n";
    expect((await readUnit("ambyte", () => other))?.storage).toEqual({ kind: "unknown" });
  });

  it("says a unit that printed nothing for ten seconds is silent, and closes its port", async () => {
    const { port, count } = unitOnPort({});

    const { reply, seconds } = await read("ambyte", port);

    expect(reply).toEqual({ printed: "", storage: { kind: "unknown" }, isSilent: true });
    expect(seconds).toBeLessThan(12);
    expect(count).toEqual({ opens: 1, closes: 1 });
  });

  it("gives a unit that prints its log the whole start of its console", async () => {
    const { port, count } = unitOnPort({
      answer: ambyteConsole(identityReply()),
      logAtMs: 3_000,
      consoleAtMs: 30_000,
    });

    const { reply } = await read("ambyte", port);

    expect(reply).toMatchObject({ version: "2.25.1", identity: { thingName: "ambyte_bench_1" } });
    expect(count).toEqual({ opens: 1, closes: 1 });
  });

  it("takes a port that went while it listened for gone, not for a silent unit", async () => {
    const { port } = unitOnPort({ goneAtMs: 5_000 });

    const { reply, lost } = await read("ambyte", port);

    expect(reply).toBeUndefined();
    expect(lost).toEqual([""]);
  });

  it("stops waiting for an answer the moment the unit's cable is pulled", async () => {
    const { port, count } = unitOnPort({ answer: ambyteConsole(""), goneAtMs: 5_000 });

    const { seconds } = await read("ambyte", port);

    expect(seconds).toBeLessThan(6);
    expect(count.opens).toBe(1);
  });

  it("takes a port that went while the unit was naming itself for gone, and keeps what it had printed", async () => {
    const { port } = unitOnPort({ answer: ambyteConsole(""), logAtMs: 1_000, goneAtMs: 5_000 });

    const { reply, lost } = await read("ambyte", port);

    expect(reply).toBeUndefined();
    expect(lost).toEqual([expect.stringContaining("boot: ESP-IDF")]);
  });

  it("keeps the boot log of a unit whose port went before its console came up", async () => {
    const { port } = unitOnPort({ logAtMs: 3_000, goneAtMs: 5_000 });

    const { reply, lost } = await read("ambyte", port);

    expect(reply).toBeUndefined();
    expect(lost).toEqual(["I (312) boot: ESP-IDF"]);
  });
});
