import { z } from "zod";

import { defineEvents } from "@repo/analytics/browser/shape-event";

const count = z.number().int().min(0).max(1000000);
const id = z.uuid();
export const clickActions = ["request-create", "checkout", "return", "scan-open"] as const;
// Every product event passes this registry at runtime as well as at its call site.
export const analyticsEvents = defineEvents({
  request_created: z.object({ request_id: id, quantity: count }),
  request_approved: z.object({ request_id: id }),
  request_fulfilled: z.object({ request_id: id, quantity: count }),
  checkout: z.object({ quantity: count }),
  return: z.object({ quantity: count }),
  fault_reported: z.object({ quantity: count }),
  scan_used: z.object({ method: z.enum(["camera", "manual"]) }),
  search_used: z.object({
    surface: z.enum(["register", "global", "requests"]),
    result_count: count,
  }),
  ui_clicked: z.object({ action: z.enum(clickActions) }),
});
export type AnalyticsEvent = keyof typeof analyticsEvents;
export type AnalyticsProperties<K extends AnalyticsEvent> = z.input<(typeof analyticsEvents)[K]>;

const publicPages = new Set([
  "/",
  "/login",
  "/about",
  "/how-it-works",
  "/contact",
  "/legal/privacy",
  "/legal/cookies",
  "/legal/terms",
]);
const privatePages = new Set([
  "/assets",
  "/requests",
  "/allocations",
  "/locations",
  "/labels",
  "/scan",
  "/docs",
  "/unregistered",
  "/admin/users",
  "/admin/types",
  "/admin/reference",
  "/admin/sync",
  "/admin/notifications",
  "/admin/import",
  "/dashboard",
  "/settings",
]);
export function analyticsPage(pathname: string) {
  const path = pathname.split(/[?#]/)[0].replace(/\/$/, "") || "/";
  if (publicPages.has(path) || privatePages.has(path)) return path;
  if (/^\/assets\/[^/]+$/.test(path)) return "/assets/:tag";
  return "/other";
}
