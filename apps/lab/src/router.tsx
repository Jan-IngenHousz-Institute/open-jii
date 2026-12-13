import "./lib/zod-config.ts";
import { createRouter as createTanStackRouter } from "@tanstack/react-router";
import { setupRouterSsrQueryIntegration } from "@tanstack/react-router-ssr-query";
import { getGlobalStartContext } from "@tanstack/react-start";

import { getContext } from "./integrations/tanstack-query/root-provider.tsx";
import { routeTree } from "./routeTree.gen.ts";

export function getRouter() {
  const context = getContext();

  const router = createTanStackRouter({
    routeTree,
    ssr: { nonce: getGlobalStartContext()?.nonce },
    context,
    scrollRestoration: true,
    defaultPreload: "intent",
    defaultPreloadStaleTime: 0,
  });

  setupRouterSsrQueryIntegration({ router, queryClient: context.queryClient });

  return router;
}

declare module "@tanstack/react-router" {
  interface Register {
    router: ReturnType<typeof getRouter>;
  }
}
