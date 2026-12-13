import "./lib/zod-config.ts";
import {
  createCsrfMiddleware,
  createMiddleware,
  createServerOnlyFn,
  createStart,
} from "@tanstack/react-start";
import { setResponseHeader } from "@tanstack/react-start/server";

import { contentSecurityPolicy } from "./common/http/content-security-policy.ts";
import { isCanonicalOrigin } from "./common/http/origin.server.ts";

const canonicalOrigin = createServerOnlyFn((origin: string, request: Request) =>
  isCanonicalOrigin(origin, request, process.env),
);
const csrf = createCsrfMiddleware({
  filter: (context) => context.handlerType === "serverFn",
  // The public HTTPS origin stays authoritative behind the HTTP ALB hop.
  origin: (origin, context) => canonicalOrigin(origin, context.request),
});
const csp = createMiddleware().server(async ({ next }) => {
  const nonce =
    process.env.NODE_ENV === "production"
      ? Buffer.from(crypto.getRandomValues(new Uint8Array(24))).toString("base64")
      : undefined;
  if (nonce) setResponseHeader("Content-Security-Policy", contentSecurityPolicy(nonce));
  return next({ context: { nonce } });
});
export const startInstance = createStart(() => ({
  requestMiddleware: [csp, csrf],
}));
