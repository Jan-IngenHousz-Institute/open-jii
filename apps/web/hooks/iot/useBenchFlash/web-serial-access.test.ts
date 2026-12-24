import type { BenchFlashFamily } from "@/util/firmware-family";
import { beforeEach, describe, expect, it, vi } from "vitest";

import type { ITransportAdapter } from "@repo/iot";
import type { SerialPort } from "@repo/iot/transport/web";

import { WebSerialAccess } from "./web-serial-access";

/** What the unit on the port answers a line with, and what it prints for any other. */
const unit = vi.hoisted(() => ({ replies: new Map<string, string>(), otherwise: "" }));

vi.mock("@repo/iot/transport/web", () => ({
  WebSerialAdapter: {
    connect: (): Promise<ITransportAdapter> => {
      let listener: (data: string) => void = () => undefined;
      return Promise.resolve({
        isConnected: () => true,
        send: (data) => {
          const reply = unit.replies.get(data.trim()) ?? unit.otherwise;
          queueMicrotask(() => listener(reply));
          return Promise.resolve();
        },
        onDataReceived: (callback) => {
          listener = callback;
        },
        onStatusChanged: () => undefined,
        disconnect: () => Promise.resolve(),
      });
    },
  },
}));

const PORT: SerialPort = {
  readable: null,
  writable: null,
  open: () => Promise.resolve(),
  close: () => Promise.resolve(),
  getInfo: () => ({}),
  setSignals: () => Promise.resolve(),
  addEventListener: () => undefined,
  removeEventListener: () => undefined,
};

const PROMPT = "ambyte> ";
const consoleReply = (reply: string) => `\r\n${reply}\r\n${PROMPT}`;

const identityReply = (more: object) =>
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

/** Reads the Ambyte on the port, with the driver's waits passed at once. */
async function readAmbyte() {
  vi.useFakeTimers();
  try {
    const reading = new WebSerialAccess("ambyte").read(PORT);
    await vi.advanceTimersByTimeAsync(120_000);
    return await reading;
  } finally {
    vi.useRealTimers();
  }
}

async function replyOf(family: BenchFlashFamily) {
  const access = new WebSerialAccess(family);
  vi.spyOn(access, "pause").mockResolvedValue(undefined);
  return access.read(PORT);
}

async function versionRead(family: BenchFlashFamily) {
  return (await replyOf(family))?.version;
}

beforeEach(() => {
  unit.replies.clear();
  unit.otherwise = "error:unknown_command\r\n";
});

describe("WebSerialAccess", () => {
  it("reads the whole version an Ambit printed, so a developer build is not its release", async () => {
    unit.replies.set("hello", "NEW AmbitV003 Ready FW:1.4.0-2-gabc123-dirty\r\n");

    expect(await versionRead("ambit")).toBe("1.4.0-2-gabc123-dirty");
  });

  it("reads the version a MiniPAR names in its hello", async () => {
    unit.replies.set("hello", "MiniPAR,1.1,1.7.1\r\n");

    expect(await versionRead("minipar")).toBe("1.7.1");
  });

  it("names no version for a unit of another family", async () => {
    unit.replies.set("hello", "MiniPAR,1.1,1.7.1\r\n");

    expect(await versionRead("ambit")).toBeUndefined();
  });

  it("asks an Ambit for its MAC, which older firmware does not say", async () => {
    const info = JSON.stringify({ status: "success", data: { device_id: "34:85:18:AB:CD:EF" } });
    unit.replies.set("hello", "NEW AmbitV003 Ready FW:1.4.0\r\n");
    unit.replies.set('{"command":"INFO"}', `${info}\n`);
    expect(await replyOf("ambit")).toMatchObject({ serial: "34:85:18:AB:CD:EF" });

    unit.replies.delete('{"command":"INFO"}');
    expect((await replyOf("ambit"))?.serial).toBeUndefined();
  });
});

describe("WebSerialAccess for an Ambyte", () => {
  beforeEach(() => {
    unit.replies.set("", consoleReply(""));
    unit.otherwise = "";
  });

  it("holds the formats the firmware declares, or that it declares none", async () => {
    const formats = { readable: [1], written: 1, fallback: 1 };
    unit.replies.set("identity", identityReply({ storage: formats }));
    expect(await readAmbyte()).toMatchObject({
      version: "2.25.1",
      serial: "94:A9:90:1C:2B:3D",
      storage: { kind: "declared", formats },
    });

    unit.replies.set("identity", identityReply({}));
    expect((await readAmbyte())?.storage).toEqual({ kind: "declared", formats: null });
  });

  it("takes firmware from before the identity command for one that declares none", async () => {
    unit.replies.set("identity", consoleReply("Unrecognized command"));

    expect(await readAmbyte()).toMatchObject({ storage: { kind: "declared", formats: null } });
  });

  it("knows nothing of a unit that printed no prompt, and keeps what it did print", async () => {
    unit.replies.clear();
    unit.otherwise = "I (9000) sd_card: recovering\r\n";

    const reply = await readAmbyte();

    expect(reply?.storage).toEqual({ kind: "unknown" });
    expect(reply?.printed).toContain("sd_card: recovering");
  });

  it.each([
    ["a storage manifest it cannot read", identityReply({ storage: { readable: [], written: 2 } })],
    ["an identity that failed", consoleReply("Command returned non-zero error code: 0x1 (ERROR)")],
  ])("knows nothing of a unit that answered with %s", async (_name, reply) => {
    unit.replies.set("identity", reply);

    expect((await readAmbyte())?.storage).toEqual({ kind: "unknown" });
  });

  it("takes a unit whose boot ROM read an erased header for a blank one", async () => {
    unit.replies.clear();
    unit.otherwise = "ESP-ROM:esp32s3-20210327\r\ninvalid header: 0xffffffff\r\n";
    expect((await readAmbyte())?.storage).toEqual({ kind: "blank" });

    unit.otherwise = "invalid header: 0x20746f6e\r\n";
    expect((await readAmbyte())?.storage).toEqual({ kind: "unknown" });
  });
});
