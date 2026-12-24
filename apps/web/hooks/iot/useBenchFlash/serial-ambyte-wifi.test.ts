import { describe, expect, it } from "vitest";

import type { SerialPort } from "@repo/iot/transport/web";

import { AmbyteWifiCheck } from "./ambyte-wifi-check";
import { SerialAmbyteWifi } from "./serial-ambyte-wifi";

const PROMPT = "ambyte> ";

/**
 * An Ambyte on a serial port that counts how often it is opened. Opening the port restarts the
 * unit, so `statusOutput` gets the number of the question since the last open.
 */
function ambyteOnPort(statusOutput: (question: number) => string) {
  const count = { opens: 0, closes: 0 };

  const port: SerialPort = {
    readable: null,
    writable: null,
    open: () => {
      count.opens += 1;
      let question = 0;
      const toPage = new TransformStream<Uint8Array, Uint8Array>();
      const unit = toPage.writable.getWriter();
      const print = (text: string) => void unit.write(new TextEncoder().encode(text));

      port.readable = toPage.readable;
      port.writable = new WritableStream<Uint8Array>({
        write: (chunk) => {
          const line = new TextDecoder().decode(chunk).trim();
          if (line === "status") {
            question += 1;
            print(`status\r\n${statusOutput(question)}\r\n${PROMPT}`);
            return;
          }
          print(`\r\n${PROMPT}`);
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

/** The bench's check over the port, on a clock that moves only when it waits. */
function askWifi(portOf: () => SerialPort | undefined) {
  let nowMs = 0;
  const clock = {
    now: () => nowMs,
    pause: (ms: number) => {
      nowMs += ms;
      return Promise.resolve();
    },
  };
  return new AmbyteWifiCheck(["JII-Field"], new SerialAmbyteWifi(portOf), clock).run();
}

describe("SerialAmbyteWifi", () => {
  it("opens the port once for every question, so the unit is not restarted while it joins", async () => {
    const { port, count } = ambyteOnPort(
      (question) => ` - Wi-Fi: ${question < 3 ? "disconnected" : "connected"} (provisioned: yes)`,
    );

    const outcome = await askWifi(() => port);

    expect(outcome).toEqual({ outcome: "joined", networks: ["JII-Field"] });
    expect(count).toEqual({ opens: 1, closes: 1 });
  });

  it("closes the port when the unit refuses the question", async () => {
    const { port, count } = ambyteOnPort(() => "Unrecognized command");

    const outcome = await askWifi(() => port);

    expect(outcome).toEqual({ outcome: "notChecked", unitMessage: "Unrecognized command" });
    expect(count).toEqual({ opens: 1, closes: 1 });
  });

  it("says not checked when the restarted unit has no port", async () => {
    expect(await askWifi(() => undefined)).toEqual({ outcome: "notChecked" });
  });
});
