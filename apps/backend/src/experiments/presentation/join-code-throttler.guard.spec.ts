import { Reflector } from "@nestjs/core";
import { ThrottlerStorageService } from "@nestjs/throttler";

import { JoinCodeThrottlerGuard } from "./join-code-throttler.guard";

class TestGuard extends JoinCodeThrottlerGuard {
  tracker(viewer: string, userId?: string) {
    return this.getTracker({
      headers: { "x-forwarded-for": viewer },
      session: userId ? { user: { id: userId } } : undefined,
    });
  }
}

it("prefers the participant and falls back to one tracker for the IPv6 network", async () => {
  const guard = new TestGuard([], new ThrottlerStorageService(), new Reflector());

  expect(await guard.tracker("2001:db8:0:1::a", "participant")).toBe("participant");
  expect(await guard.tracker("2001:db8:0:1::a")).toBe("2001:db8:0:1");
  expect(await guard.tracker("2001:db8:0:1::b")).toBe("2001:db8:0:1");
});
