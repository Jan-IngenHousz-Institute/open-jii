import { Injectable } from "@nestjs/common";
import { ThrottlerGuard } from "@nestjs/throttler";

import { resolveForwardedClientAddress } from "../utils/forwarded-client-address";

interface ThrottledRequest {
  headers?: Record<string, string | string[] | undefined>;
  ip?: string;
}

@Injectable()
export class ClientIpThrottlerGuard extends ThrottlerGuard {
  protected getTracker(req: ThrottledRequest): Promise<string> {
    return Promise.resolve(
      resolveForwardedClientAddress(req.headers?.["x-forwarded-for"], { allowSingleHop: true }) ??
        req.ip ??
        "",
    );
  }
}
