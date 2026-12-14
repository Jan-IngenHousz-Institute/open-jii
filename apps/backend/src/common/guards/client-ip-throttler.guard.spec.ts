import { Reflector } from "@nestjs/core";
import { ThrottlerStorageService } from "@nestjs/throttler";

import { ClientIpThrottlerGuard } from "./client-ip-throttler.guard";

class TestGuard extends ClientIpThrottlerGuard {
  tracker(forwardedFor?: string, ip?: string) {
    return this.getTracker({ headers: { "x-forwarded-for": forwardedFor }, ip });
  }
}

describe("ClientIpThrottlerGuard", () => {
  const guard = new TestGuard([], new ThrottlerStorageService(), new Reflector());

  it.each(["invalid, 203.0.113.1", "192.0.2.1, invalid"])(
    "uses the request IP when a trusted position is malformed: %s",
    async (forwardedFor) => {
      expect(await guard.tracker(forwardedFor, "192.0.2.10")).toBe("192.0.2.10");
    },
  );

  it("counts an IPv4-mapped viewer as its IPv4 address", async () => {
    expect(await guard.tracker("::ffff:192.0.2.1, 203.0.113.1", "192.0.2.10")).toBe("192.0.2.1");
  });

  it("uses the empty tracker when neither request address is available", async () => {
    expect(await guard.tracker()).toBe("");
  });

  it("shares a tracker within one IPv6 network", async () => {
    const first = await guard.tracker("2001:db8:0:1::a, 203.0.113.1");
    const second = await guard.tracker(undefined, "2001:0DB8:0:1::b");
    const next = await guard.tracker("2001:db8:0:2::a, 203.0.113.1");
    expect(first).toBe(second);
    expect(first).not.toBe(next);
  });
});
