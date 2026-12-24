import { describe, expect, it } from "vitest";

import type { AmbyteWifiReading } from "@repo/iot";
import { AmbyteRefusal, AmbyteTransportError } from "@repo/iot";

import { AmbyteWifiCheck, JOIN_WAIT_SECONDS } from "./ambyte-wifi-check";
import type { AmbyteWifi } from "./ambyte-wifi-check";

const NETWORKS = ["JII-Field"];

type Answer = AmbyteWifiReading | null | Error;

const JOINED: AmbyteWifiReading = { connected: true, provisioned: true };
const NOT_JOINED: AmbyteWifiReading = { connected: false, provisioned: true };

/**
 * The check over a unit that gives each answer once and repeats the last, on a clock that moves
 * only when the check waits.
 */
async function checkWifi(...answers: [Answer, ...Answer[]]) {
  let nowMs = 0;
  let asked = 0;
  let sessions = 0;

  const wifi: AmbyteWifi = {
    during: (work) => {
      sessions += 1;
      return work(() => {
        const answer = answers[Math.min(asked, answers.length - 1)];
        asked += 1;
        return answer instanceof Error ? Promise.reject(answer) : Promise.resolve(answer);
      });
    },
  };
  const clock = {
    now: () => nowMs,
    pause: (ms: number) => {
      nowMs += ms;
      return Promise.resolve();
    },
  };

  const outcome = await new AmbyteWifiCheck(NETWORKS, wifi, clock).run();
  return { outcome, asked, sessions, waitedMs: nowMs };
}

describe("AmbyteWifiCheck", () => {
  it("says joined at once when the unit is already on its network", async () => {
    const { outcome, asked, waitedMs } = await checkWifi(JOINED);

    expect(outcome).toEqual({ outcome: "joined", networks: NETWORKS });
    expect(asked).toBe(1);
    expect(waitedMs).toBe(0);
  });

  it("asks again in the same console session until the unit joined", async () => {
    const { outcome, asked, sessions } = await checkWifi(NOT_JOINED, NOT_JOINED, JOINED);

    expect(outcome).toEqual({ outcome: "joined", networks: NETWORKS });
    expect(asked).toBe(3);
    expect(sessions).toBe(1);
  });

  it("says not joined, naming the network, once the wait is over", async () => {
    const { outcome, waitedMs } = await checkWifi(NOT_JOINED);

    expect(outcome).toEqual({ outcome: "notJoined", networks: NETWORKS, seconds: 60 });
    expect(waitedMs).toBe(JOIN_WAIT_SECONDS * 1000);
  });

  it("reads past an answer without the Wi-Fi line", async () => {
    const { outcome } = await checkWifi(null, JOINED);

    expect(outcome).toEqual({ outcome: "joined", networks: NETWORKS });
  });

  it("keeps the last readable answer when the later ones lack the line", async () => {
    const { outcome } = await checkWifi(NOT_JOINED, null);

    expect(outcome).toMatchObject({ outcome: "notJoined" });
  });

  it("says not checked, never not joined, when status never says", async () => {
    const { outcome } = await checkWifi(null);

    expect(outcome).toEqual({ outcome: "notChecked" });
  });

  it("says not checked when the link is lost, even after a not joined", async () => {
    const { outcome } = await checkWifi(
      NOT_JOINED,
      new AmbyteTransportError("The reply never finished"),
    );

    expect(outcome).toEqual({ outcome: "notChecked" });
  });

  it("keeps what the unit printed when it refuses status", async () => {
    const { outcome } = await checkWifi(
      new AmbyteRefusal("status", "failed", "Unrecognized command "),
    );

    expect(outcome).toEqual({ outcome: "notChecked", unitMessage: "Unrecognized command" });
  });
});
