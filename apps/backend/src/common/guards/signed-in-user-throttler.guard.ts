import { Injectable } from "@nestjs/common";

import { ClientIpThrottlerGuard } from "./client-ip-throttler.guard";

interface ThrottledRequest {
  session?: { user?: { id?: string } };
  headers?: Record<string, string | string[] | undefined>;
  ip?: string;
}

/**
 * Keys the throttle on the signed-in person. An office or a field site sends everyone from one
 * address, so one person must not use up the bucket for all of them, and a person whose address
 * changes must not get a fresh bucket each time. Without a session, as on a request seen before
 * one is attached, it falls back to the client address by the same rule as its parent.
 */
@Injectable()
export class SignedInUserThrottlerGuard extends ClientIpThrottlerGuard {
  protected getTracker(req: ThrottledRequest): Promise<string> {
    const userId = req.session?.user?.id;
    return userId ? Promise.resolve(userId) : super.getTracker(req);
  }
}
