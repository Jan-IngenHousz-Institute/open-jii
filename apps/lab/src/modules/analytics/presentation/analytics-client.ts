import type { PostHog, PostHogConfig } from "posthog-js";

import { CONSENT_COOKIE, consentCookie, readConsent } from "../core/models/analytics-consent.ts";
import {
  analyticsEvents,
  analyticsPage,
  clickActions,
  sanitizeAnalyticsEvent,
} from "../core/models/analytics-events.ts";
import type { AnalyticsEvent, AnalyticsProperties } from "../core/models/analytics-events.ts";

export type AnalyticsSDK = Pick<
  PostHog,
  "capture" | "identify" | "reset" | "set_config" | "opt_out_capturing" | "shutdown"
>;
type LoadSDK = (
  key: string,
  config: Partial<PostHogConfig>,
  allowed: () => boolean,
) => Promise<AnalyticsSDK | undefined>;

async function loadSDK(key: string, config: Partial<PostHogConfig>, allowed: () => boolean) {
  const [{ PostHog }] = await Promise.all([
    import("posthog-js/no-external"),
    import("posthog-js/dist/exception-autocapture"),
  ]);
  if (!allowed()) return undefined;
  const instance = new PostHog();
  instance.init(key, config);
  return instance;
}

function persistConsent(accepted: boolean) {
  document.cookie = consentCookie(accepted, location.protocol === "https:");
}

export class AnalyticsClient {
  private sdk?: AnalyticsSDK;
  private pending?: Promise<void>;
  private generation = 0;
  private abort?: AbortController;
  private userId: string | null = null;
  private identifiedUser: string | null = null;
  private page = "/";
  private listeners = new Set<() => void>();
  private channel?: BroadcastChannel;

  key: string;
  private loader: LoadSDK;

  constructor(key: string, loader: LoadSDK = loadSDK) {
    this.key = key;
    this.loader = loader;
  }
  setKey(key: string) {
    if (key.trim() === this.key) return;
    this.stop();
    this.key = key.trim();
  }
  get consent() {
    return readConsent(document.cookie);
  }
  get enabled() {
    return !!this.key;
  }
  get active() {
    return this.enabled && this.consent === "accepted";
  }
  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };
  private notify() {
    for (const listener of this.listeners) listener();
  }

  connect() {
    if (!this.enabled) return () => {};
    if (typeof BroadcastChannel !== "undefined") {
      this.channel = new BroadcastChannel("equipment-analytics-consent");
      this.channel.onmessage = () => this.reconcile();
    }
    const refresh = () => this.reconcile();
    const click = (event: MouseEvent) => {
      if (!this.active || !(event.target instanceof Element)) return;
      const action = event.target
        .closest("button[data-attr],a[data-attr]")
        ?.getAttribute("data-attr");
      const parsed = analyticsEvents.ui_clicked.safeParse({ action });
      if (parsed.success && clickActions.includes(parsed.data.action))
        this.capture("ui_clicked", parsed.data);
    };
    window.addEventListener("focus", refresh);
    window.addEventListener("pageshow", refresh);
    document.addEventListener("click", click);
    this.reconcile();
    return () => {
      window.removeEventListener("focus", refresh);
      window.removeEventListener("pageshow", refresh);
      document.removeEventListener("click", click);
      this.channel?.close();
      this.channel = undefined;
      this.stop();
    };
  }
  private reconcile() {
    if (this.active) void this.start();
    else this.stop();
    this.notify();
  }
  choose(accepted: boolean) {
    if (!this.enabled) return;
    // Persist the new choice before touching the SDK or its pending requests.
    persistConsent(accepted);
    if (this.active) void this.start();
    else this.stop();
    this.channel?.postMessage("changed");
    this.notify();
  }
  async start() {
    if (!this.active || this.sdk) return;
    if (this.pending) return this.pending;
    const generation = ++this.generation;
    const bootstrapUser = this.userId;
    const abort = new AbortController();
    this.abort = abort;
    // The installed SDK forwards fetch_options to fetch. Abort also prevents
    // failed requests being retried after withdrawal. Beacon fallback is off.
    const fetchOptions = {
      cache: "no-store" as const,
      signal: abort.signal,
      credentials: "same-origin" as const,
    };
    this.pending = (async () => {
      try {
        // Loading the package is deferred until consent. Check again after the
        // asynchronous import, before init can create storage or send anything.
        const sdk = await this.loader(
          this.key,
          {
            bootstrap: {
              distinctID: bootstrapUser ?? crypto.randomUUID(),
              isIdentifiedID: !!bootstrapUser,
            },
            api_host: "/ingest",
            ui_host: "https://eu.posthog.com",
            person_profiles: "identified_only",
            persistence: "memory",
            disable_persistence: true,
            consent_persistence_name: CONSENT_COOKIE,
            opt_out_capturing_persistence_type: "cookie",
            cookie_expiration: 180,
            cross_subdomain_cookie: false,
            opt_out_capturing_by_default: true,
            opt_out_persistence_by_default: true,
            autocapture: false,
            capture_pageview: false,
            capture_pageleave: false,
            capture_exceptions: {
              capture_unhandled_errors: true,
              capture_unhandled_rejections: true,
              capture_console_errors: false,
            },
            disable_session_recording: true,
            disable_surveys: true,
            disable_conversations: true,
            disable_product_tours: true,
            disable_external_dependency_loading: true,
            advanced_disable_flags: true,
            capture_dead_clicks: false,
            capture_performance: false,
            enable_heatmaps: false,
            capture_webmcp: false,
            enable_recording_console_log: false,
            save_campaign_params: false,
            save_referrer: false,
            ip: false,
            request_batching: false,
            disable_compression: true,
            disable_beacon: true,
            api_transport: "fetch",
            fetch_options: fetchOptions,
            before_send: (event) =>
              this.active && generation === this.generation
                ? sanitizeAnalyticsEvent(event, this.page)
                : null,
          },
          () => generation === this.generation && this.active,
        );
        if (!sdk) return;
        if (generation !== this.generation || !this.active) {
          abort.abort();
          sdk.set_config({ capture_exceptions: false });
          await sdk.shutdown();
          return;
        }
        this.sdk = sdk;
        this.identifiedUser = bootstrapUser;
        this.identify();
        sdk.capture("$pageview");
      } catch {
        /* Analytics must never interrupt equipment workflows. */
      } finally {
        if (generation === this.generation) this.pending = undefined;
      }
    })();
    return this.pending;
  }
  private stop() {
    ++this.generation;
    this.abort?.abort();
    this.abort = undefined;
    this.pending = undefined;
    const sdk = this.sdk;
    this.sdk = undefined;
    this.identifiedUser = null;
    if (sdk) {
      sdk.set_config({ capture_exceptions: false });
      // Memory persistence contains all PostHog identifiers. reset clears it;
      // restore our essential choice because reset also removes SDK consent.
      const accepted = this.consent === "accepted";
      sdk.opt_out_capturing();
      sdk.reset(true);
      // PostHog retains an opt-out timestamp after reset for cross-tab replay.
      // Recording is disabled and Lab broadcasts consent changes itself.
      document.cookie = `${CONSENT_COOKIE}_out_at=; Expires=Thu, 01 Jan 1970 00:00:00 GMT; Max-Age=0; Path=/; SameSite=Lax${location.protocol === "https:" ? "; Secure" : ""}`;
      persistConsent(accepted);
      void sdk.shutdown();
    }
  }
  setPage(pathname: string) {
    const page = analyticsPage(pathname);
    if (page === this.page) return;
    this.page = page;
    if (this.active) this.sdk?.capture("$pageview");
  }
  setUser(id: string | null) {
    this.userId = id && /^[a-zA-Z0-9_-]{1,128}$/.test(id) ? id : null;
    if (this.active) this.identify();
  }
  private identify() {
    if (!this.sdk || this.userId === this.identifiedUser) return;
    if (this.identifiedUser) {
      this.sdk.reset(true);
      persistConsent(true);
    }
    this.identifiedUser = this.userId;
    if (this.userId) this.sdk.identify(this.userId);
  }
  capture<K extends AnalyticsEvent>(event: K, properties: AnalyticsProperties<K>) {
    if (!this.active || !this.sdk) return;
    const result = analyticsEvents[event].safeParse(properties);
    if (result.success) {
      try {
        this.sdk.capture(event, result.data);
      } catch {
        /* A successful command stays successful if analytics fails. */
      }
    }
  }
}

let browserClient: AnalyticsClient | undefined;
export function getAnalytics() {
  if (typeof window === "undefined") return undefined;
  if (!browserClient) browserClient = new AnalyticsClient("");
  return browserClient;
}
export function captureAnalytics<K extends AnalyticsEvent>(
  event: K,
  properties: AnalyticsProperties<K>,
) {
  getAnalytics()?.capture(event, properties);
}
