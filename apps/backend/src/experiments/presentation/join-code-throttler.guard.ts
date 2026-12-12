import { Injectable } from "@nestjs/common";

import { ClientIpThrottlerGuard } from "../../common/guards/client-ip-throttler.guard";

interface ThrottledRequest {
  session?: { user?: { id?: string } };
  headers?: Record<string, string | string[] | undefined>;
  ip?: string;
}

/**
 * Keys the throttle on the signed-in user. Both routes require a session, so the
 * user id is the honest bucket: sharing an office IP must not make one participant's
 * scan exhaust everyone else's, and a rotating IP must not mint fresh buckets.
 *
 * Until a session is attached, the guard uses the second-to-last forwarded entry,
 * a lone forwarded entry, or the request IP.
 */
@Injectable()
export class JoinCodeThrottlerGuard extends ClientIpThrottlerGuard {
  protected getTracker(req: ThrottledRequest): Promise<string> {
    const userId = req.session?.user?.id;
    if (userId) {
      return Promise.resolve(userId);
    }

    return super.getTracker(req);
  }
}
