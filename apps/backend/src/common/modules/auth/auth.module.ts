import { AuthModule } from "@thallesp/nestjs-better-auth";

import { auth } from "@repo/auth/server";

import { jsonOutsideMcp, urlencodedOutsideMcp } from "../../config/body-parser";
import { setAuthClientNetworkKey } from "../../middleware/auth-client-network.middleware";

export function withStandardRetryAfter(response: Response): Response {
  const retryAfter = response.headers.get("X-Retry-After");
  if (response.status !== 429 || !retryAfter || response.headers.has("Retry-After")) {
    return response;
  }

  const headers = new Headers(response.headers);
  headers.set("Retry-After", retryAfter);
  return new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers,
  });
}

export const backendAuthModule = AuthModule.forRoot({
  auth: {
    ...auth,
    async handler(request: Request) {
      return withStandardRetryAfter(await auth.handler(request));
    },
  },
  // AppModule registers the global guard and its session check.
  disableGlobalAuthGuard: true,
  middleware: setAuthClientNetworkKey,
  bodyParser: {
    json: { type: jsonOutsideMcp },
    urlencoded: { type: urlencodedOutsideMcp },
  },
});
