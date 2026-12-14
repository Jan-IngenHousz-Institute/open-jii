import type { ZodType } from "zod";

import { redactRequestUrl } from "../redact-url.ts";
import type { Environment } from "./consent.ts";

export type Registry = Record<string, ZodType<Record<string, unknown>>>;
export function defineEvents<T extends Registry>(events: T): T {
  return events;
}
export interface BrowserOptions {
  environment: Environment;
  service: "web" | "lab";
  events: Registry;
  routeTemplate: (pathname: string) => string;
}
export interface CapturedEvent {
  event: string;
  properties: Record<string, unknown>;
  $set?: Record<string, unknown>;
  $set_once?: Record<string, unknown>;
}

const campaigns = new Set(["utm_source", "utm_medium", "utm_campaign", "utm_content", "utm_term"]);

// Strip before decoding: an escaped space or slash belongs to the private value,
// even though it would end a query or a route segment after decoding.
export function stripUrlDetails(text: string) {
  return text
    .replace(/(?:[?#]|%(?:25)*(?:3f|23))\S+/gi, "")
    .replace(/(?:\/|%(?:25)*2f)join(?:\/|%(?:25)*2f)[^\s/?#]+/gi, "/join/:code");
}

function templatePaths(text: string, route?: BrowserOptions["routeTemplate"]) {
  const stripped = stripUrlDetails(text);
  if (!route) return stripped;
  return stripped.replace(
    /(https?:\/\/[^\s/]+)?(\/\S+)/gi,
    (match: string, origin: string | undefined, path: string) => {
      const template = route(path);
      return template.includes("/:") ? (origin ?? "") + template : match;
    },
  );
}

export function scrub(text: string, route?: BrowserOptions["routeTemplate"]) {
  text = templatePaths(text, route);
  // Decode individual runs so malformed escapes elsewhere cannot hide an address.
  for (let pass = 0; pass < 8 && /%[a-f\d]{2}/i.test(text); pass++) {
    text = text.replace(/(?:%[a-f\d]{2})+/gi, (encoded) =>
      new TextDecoder().decode(
        Uint8Array.from(encoded.slice(1).split("%"), (hex) => parseInt(hex, 16)),
      ),
    );
    text = templatePaths(text, route);
  }
  // Never send an only partially decoded value when the nesting limit is reached.
  if (/%[a-f\d]{2}/i.test(text)) return "[redacted]";
  return text
    .replace(/\blab:[\w-]+/gi, "[id]")
    .replace(/[\w.+%-]+@[\w.-]+\.[a-z]+/gi, "[email]")
    .replace(/[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}/gi, "[id]")
    .replace(
      /\b[ABCDEFGHJKMNPQRSTUVWXYZ23456789]{4}-?[ABCDEFGHJKMNPQRSTUVWXYZ23456789]{4}\b/g,
      "[code]",
    )
    .replace(/\b(?:[A-Z][A-Z0-9]{0,15}-\d{3,}|S\d{8})\b/gi, "[tag]");
}

export function templateUrl(raw: string, route: BrowserOptions["routeTemplate"], campaign = false) {
  try {
    const url = new URL(redactRequestUrl(raw), location.origin);
    if (!["https:", "http:"].includes(url.protocol)) return "";
    const query = new URLSearchParams();
    if (campaign)
      for (const [key, value] of url.searchParams)
        if (campaigns.has(key)) query.set(key, scrub(value));
    return url.origin + route(url.pathname) + (query.size ? "?" + query.toString() : "");
  } catch {
    return "";
  }
}

interface AttributionStore {
  sessionPersistence?: {
    register_once(properties: Record<string, unknown>, defaultValue: undefined): boolean;
    register(properties: Record<string, unknown>): boolean;
  };
  register_once(properties: Record<string, unknown>): void;
  register(properties: Record<string, unknown>): void;
  get_property(key: string): unknown;
  onSessionId(cb: (sessionId: string) => void): () => void;
}

// The SDK derives flags and $set_once from these entries independently of before_send.
export function storeAttribution(sdk: AttributionStore, route: BrowserOptions["routeTemplate"]) {
  const entry = () => ({
    r: document.referrer ? new URL(document.referrer).origin : "$direct",
    u: templateUrl(location.href, route, true),
  });
  sdk.register_once({ $initial_person_info: entry() });
  sdk.sessionPersistence?.register_once(
    {
      $referrer: entry().r,
      $referring_domain: document.referrer ? new URL(document.referrer).host : "$direct",
    },
    undefined,
  );
  sdk.onSessionId((sessionId) => {
    const previous = sdk.get_property("$client_session_props") as
      | { sessionId?: string; props?: { u?: string; r?: string } }
      | undefined;
    const stored = previous?.sessionId === sessionId ? previous.props : undefined;
    const props = stored?.u
      ? {
          u: templateUrl(stored.u, route, true),
          r: stored.r && stored.r !== "$direct" ? new URL(stored.r).origin : "$direct",
        }
      : entry();
    sdk.register({ $client_session_props: { sessionId, props } });
  });
}

function clean(
  value: unknown,
  route: BrowserOptions["routeTemplate"],
  exception = false,
  key = "",
): unknown {
  if (Array.isArray(value)) return value.map((item) => clean(item, route, exception, key));
  if (typeof value === "string") {
    if (/referrer$/i.test(key) && value !== "$direct") {
      try {
        return new URL(value).origin;
      } catch {
        return "";
      }
    }
    if (exception && (key === "filename" || key === "abs_path")) {
      const path = value.split(/[?#]/)[0];
      if (
        /^(?:https?:\/\/[^/]+)?\/(?:_next\/static|_build)\/[\w./-]+\.m?js$|^[\w.-]+\.m?js$/i.test(
          path,
        )
      )
        return path;
      return templateUrl(path, route);
    }
    if (/pathname$/i.test(key)) return route(value.split(/[?#]/)[0]);
    if (/url$|href$/i.test(key)) return templateUrl(value, route, true);
    return exception ? scrub(value, route) : value;
  }
  if (!value || typeof value !== "object" || value instanceof Date) return value;
  const result: Record<string, unknown> = {};
  for (const [field, item] of Object.entries(value)) {
    if (field === "$ip" || field === "title" || field === "__proto__") continue;
    const name = /^https?:\/\//.test(field) ? templateUrl(field, route, true) : field;
    result[name] = clean(item, route, exception || field.startsWith("$exception"), field);
  }
  return result;
}

export function shapeEvent(
  { events, environment, service, routeTemplate }: BrowserOptions,
  accepted: boolean,
  session?: () => AttributionStore["sessionPersistence"],
) {
  return <T extends CapturedEvent>(event: T | null): T | null => {
    if (!event || environment === "local") return null;
    const p = event.properties;
    if (
      !accepted &&
      (p.distinct_id !== "$posthog_cookieless" ||
        p.$cookieless_mode !== true ||
        event.event === "$snapshot" ||
        event.event === "$identify")
    )
      return null;
    if (!event.event.startsWith("$")) {
      if (!Object.hasOwn(events, event.event)) return null;
      const parsed = events[event.event].safeParse(p);
      if (!parsed.success) return null;
      for (const field of Object.keys(p))
        if (
          !field.startsWith("$") &&
          field !== "token" &&
          field !== "distinct_id" &&
          !campaigns.has(field)
        )
          delete p[field];
      Object.assign(p, parsed.data);
    }
    if (event.event !== "$snapshot") {
      if (!p.$referrer && document.referrer) {
        const origin = new URL(document.referrer);
        p.$referrer = origin.origin;
        p.$referring_domain = origin.hostname;
      }
      if (!p.$referrer) {
        p.$referrer = "$direct";
        p.$referring_domain = "$direct";
      }
      const query = new URLSearchParams(location.search);
      if ([...campaigns].some((key) => query.has(key))) {
        const params = Object.fromEntries(
          [...campaigns].map((key) => [key, query.has(key) ? scrub(query.get(key) ?? "") : null]),
        );
        Object.assign(p, params);
        if (accepted) session?.()?.register(params);
      }
    }
    const shaped =
      event.event === "$snapshot"
        ? event
        : (clean(event, routeTemplate, event.event === "$exception") as T);
    delete shaped.properties.$ip;
    if (!accepted) {
      delete shaped.$set;
      delete shaped.$set_once;
      delete shaped.properties.$set;
      delete shaped.properties.$set_once;
    }
    Object.assign(shaped.properties, { environment, service });
    if (service === "lab" && event.event !== "$snapshot")
      shaped.properties.page = routeTemplate(location.pathname);
    return shaped;
  };
}
