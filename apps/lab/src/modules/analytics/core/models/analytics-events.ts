import type { CaptureResult } from "posthog-js";
import { z } from "zod";

const count = z.number().int().min(0).max(1000000);
const id = z.uuid();
export const clickActions = ["request-create", "checkout", "return", "scan-open"] as const;
// Every product event passes this registry at runtime as well as at its call site.
export const analyticsEvents = {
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
};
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

const safeIdentity = z.string().regex(/^[a-zA-Z0-9_-]{1,128}$/);
const uuid = z.uuid();
const exceptionTypes = new Set([
  "Error",
  "TypeError",
  "RangeError",
  "ReferenceError",
  "SyntaxError",
  "URIError",
  "EvalError",
  "AggregateError",
]);

// Rebuild, rather than redact, SDK payloads. URLs, referrers, DOM text, person
// properties, error messages and future SDK additions never pass by default.
export function sanitizeAnalyticsEvent(event: CaptureResult, page: string): CaptureResult | null {
  const source = event.properties;
  const identity = safeIdentity.safeParse(source.distinct_id);
  if (!identity.success) return null;
  const properties: Record<string, unknown> = {
    token: source.token,
    distinct_id: identity.data,
    page: analyticsPage(page),
    $ip: null,
    $geoip_disable: true,
  };
  for (const key of ["$device_id", "$session_id", "$window_id", "$anon_distinct_id"]) {
    const value = uuid.safeParse(source[key]);
    if (value.success) properties[key] = value.data;
  }
  for (const key of ["$is_identified", "$process_person_profile"]) {
    if (typeof source[key] === "boolean") properties[key] = source[key];
  }
  if (event.event === "$exception") {
    const list = Array.isArray(source.$exception_list) ? source.$exception_list : [];
    properties.$exception_list = list.slice(0, 3).map((exception: { type?: unknown }) => ({
      type:
        typeof exception?.type === "string" && exceptionTypes.has(exception.type)
          ? exception.type
          : "Error",
      value: "Exception message removed for privacy",
    }));
    if (!list.length) return null;
  } else if (event.event !== "$pageview" && event.event !== "$identify") {
    if (!Object.hasOwn(analyticsEvents, event.event)) return null;
    const schema = analyticsEvents[event.event as AnalyticsEvent];
    const result = schema.safeParse(source);
    if (!result.success) return null;
    Object.assign(properties, result.data);
  }
  return {
    uuid: event.uuid,
    event: event.event,
    timestamp: event.timestamp,
    properties,
  };
}
