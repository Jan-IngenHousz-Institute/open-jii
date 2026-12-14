"use client";

import { usePathname } from "next/navigation";
import type { ReactNode } from "react";
import { useEffect, useState } from "react";

import { isOAuthRequestDocument } from "../lib/oauth-request-url";
import { createWebAnalytics } from "../lib/web-analytics";
import { PostHogContext } from "./posthog-context";

export function PostHogProvider({ children }: { children: ReactNode }) {
  const [client] = useState(() => {
    if (typeof document === "undefined" || isOAuthRequestDocument()) return null;
    return createWebAnalytics();
  });
  const pathname = usePathname();
  useEffect(() => client?.connect(), [client]);
  useEffect(() => client?.pageChanged(), [client, pathname]);

  return <PostHogContext.Provider value={client}>{children}</PostHogContext.Provider>;
}
