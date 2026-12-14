import { Injectable } from "@nestjs/common";
import { ThrottlerGuard } from "@nestjs/throttler";

import {
  clientNetwork,
  normalizeClientAddress,
  resolveForwardedClientAddress,
} from "../utils/forwarded-client-address";

interface ThrottledRequest {
  headers?: Record<string, string | string[] | undefined>;
  ip?: string;
}

@Injectable()
export class ClientIpThrottlerGuard extends ThrottlerGuard {
  protected getTracker(req: ThrottledRequest): Promise<string> {
    const address =
      resolveForwardedClientAddress(req.headers?.["x-forwarded-for"], { allowSingleHop: true }) ??
      normalizeClientAddress(req.ip);
    return Promise.resolve(address ? clientNetwork(address) : "");
  }
}
