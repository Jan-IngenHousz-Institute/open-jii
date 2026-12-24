import { describe, expect, it } from "vitest";

import { createMockTransport } from "../../driver/testing/mock-transport.ts";
import { REPLY_DATA_LOST, ReplyGuard } from "./reply-guard.ts";

function watching() {
  const line = createMockTransport();
  const guard = new ReplyGuard();
  guard.watch(line);
  return { line, guard };
}

describe("ReplyGuard", () => {
  it("lets a reply the line lost part of end before it refuses it", async () => {
    const { line, guard } = watching();
    let hasEnded = false;

    const reply = guard.run(async () => {
      line.simulateDataLoss();
      await Promise.resolve();
      hasEnded = true;
      return "12.5";
    });

    await expect(reply).rejects.toThrow(REPLY_DATA_LOST);
    expect(hasEnded).toBe(true);
  });

  it("names the loss rather than the timeout it led to", async () => {
    const { line, guard } = watching();

    const reply = guard.run(() => {
      line.simulateDataLoss();
      return Promise.reject(new Error("did not answer"));
    });

    await expect(reply).rejects.toThrow(REPLY_DATA_LOST);
  });

  it("takes a reply that began after the loss", async () => {
    const { line, guard } = watching();
    line.simulateDataLoss();

    await expect(guard.run(() => Promise.resolve("12.5"))).resolves.toBe("12.5");
  });

  it("takes a reply across a restart that broke the line itself", async () => {
    const { line, guard } = watching();

    const reply = guard.run(() => {
      guard.isRestarting = true;
      line.simulateDataLoss();
      return Promise.resolve("Ready");
    });

    await expect(reply).resolves.toBe("Ready");
  });

  it("works on a transport that cannot tell a loss", async () => {
    const guard = new ReplyGuard();
    guard.watch({ ...createMockTransport(), onDataLost: undefined, onLost: undefined });

    await expect(guard.run(() => Promise.resolve("12.5"))).resolves.toBe("12.5");
  });

  it("ends every wait at once when the transport itself is lost, and remembers why", async () => {
    const { line, guard } = watching();
    const silent = () => new Promise<string>(() => undefined);
    const waiting = [guard.run(silent), guard.run(silent)];

    line.simulateLoss(new Error("The device has been lost."));

    await expect(waiting[0]).rejects.toThrow("The device has been lost.");
    await expect(waiting[1]).rejects.toThrow("The device has been lost.");
    expect(guard.loss).toEqual(new Error("The device has been lost."));
  });

  it("forgets the loss with the transport it watched", () => {
    const { line, guard } = watching();
    line.simulateLoss(new Error("The device has been lost."));

    guard.watch(createMockTransport());

    expect(guard.loss).toBeUndefined();
  });
});
