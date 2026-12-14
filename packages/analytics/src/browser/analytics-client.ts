import type { input } from "zod";

import { flagPersonProperties } from "../feature-flags.ts";
import { browserConfig } from "./browser-config.ts";
import {
  clearAnalyticsStorage,
  hasCurrentAcceptance,
  rememberAcceptance,
  migrateLegacyConsent,
} from "./consent-migration.ts";
import {
  acceptanceName,
  acceptanceTime,
  storeCookie,
  identityStorage,
  consentCookie,
  readConsent,
  writeConsent,
  values,
} from "./consent.ts";
import type { AnalyticsConsent } from "./consent.ts";
import { publicAnalyticsKey } from "./public-key.ts";
import type { BrowserOptions, Registry } from "./shape-event.ts";

export interface BrowserSdk {
  init(key: string, config: ReturnType<typeof browserConfig>): void;
  identify(id: string, properties?: Record<string, string>): void;
  get_property(key: string): unknown;
  capture(name: string, properties?: Record<string, unknown>): unknown;
  captureException(error: unknown, properties?: Record<string, string>): void;
  setPersonPropertiesForFlags(properties: Record<string, string>, reload: boolean): void;
  setPersonProperties(properties: Record<string, string>): void;
  isFeatureEnabled(flag: string): boolean | undefined;
  onFeatureFlags(callback: () => void): () => void;
  set_config(config: { disable_beacon: boolean }): void;
  shutdown(): Promise<void>;
}
interface Options<R extends Registry> extends BrowserOptions {
  key: string;
  events: R;
  load: () => Promise<BrowserSdk>;
}
interface User {
  id: string;
  email?: string;
}
interface FlagProperties {
  email?: string;
  organizationIds: string[];
}
type Listener = () => void;

export class AnalyticsClient<R extends Registry = Registry> {
  private sdk?: BrowserSdk;
  private viewedPath?: string;
  private viewedWithConsent = false;
  private pendingExceptions: { error: unknown; properties?: Record<string, string> }[] = [];
  private controller?: AbortController;
  private channel?: BroadcastChannel;
  private listeners = new Set<Listener>();
  private flagListeners = new Set<Listener>();
  private unsubscribeFlags?: Listener;
  private user?: User | null;
  private flags?: FlagProperties;
  private acceptedAt?: string;
  private previousWithdrawal?: string;
  private connected = false;
  private state: AnalyticsConsent = "pending";
  private options: Options<R>;
  readonly key: string;

  constructor(options: Options<R>) {
    this.options = options;
    this.key = publicAnalyticsKey({ POSTHOG_KEY: options.key });
  }
  get enabled() {
    return !!this.key && !(this.options.service === "lab" && this.options.environment === "dev");
  }
  get active() {
    return this.enabled && this.consent === "accepted";
  }
  get consent() {
    return typeof document === "undefined"
      ? "pending"
      : readConsent(document.cookie, consentCookie(this.options.environment).name);
  }
  get ready() {
    return this.connected;
  }
  subscribe = (listener: Listener) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };
  onFeatureFlags = (listener: Listener) => {
    this.flagListeners.add(listener);
    return () => {
      this.flagListeners.delete(listener);
    };
  };
  private notifyFlags = () => {
    for (const listener of this.flagListeners) listener();
  };

  connect() {
    if (!this.enabled || this.connected) return () => undefined;
    this.connected = true;
    const cookie = consentCookie(this.options.environment);
    migrateLegacyConsent(cookie, this.key);
    if (typeof BroadcastChannel !== "undefined") {
      this.channel = new BroadcastChannel(cookie.name);
      this.channel.onmessage = this.refresh;
    }
    if ("cookieStore" in window) window.cookieStore.addEventListener("change", this.refresh);
    window.addEventListener("focus", this.refresh);
    window.addEventListener("pageshow", this.refresh);
    // Reconcile before the SDK flushes a queued batch on navigation.
    window.addEventListener("pagehide", this.refresh, true);
    document.addEventListener("visibilitychange", this.refresh);
    document.addEventListener("click", this.click);
    // Cookie expiry and changes on a sibling host do not fire a storage event.
    const timer = window.setInterval(this.refresh, 1000);
    this.reconcile(true);
    return () => {
      this.connected = false;
      this.pendingExceptions = [];
      window.clearInterval(timer);
      if ("cookieStore" in window) window.cookieStore.removeEventListener("change", this.refresh);
      window.removeEventListener("focus", this.refresh);
      window.removeEventListener("pageshow", this.refresh);
      window.removeEventListener("pagehide", this.refresh, true);
      document.removeEventListener("visibilitychange", this.refresh);
      document.removeEventListener("click", this.click);
      this.channel?.close();
      this.channel = undefined;
      this.stop();
    };
  }
  private click = (event: MouseEvent) => {
    if (!(event.target instanceof Element)) return;
    const action = event.target
      .closest("button[data-attr],a[data-attr]")
      ?.getAttribute("data-attr");
    if (action) this.send("ui_clicked", { action });
  };
  private refresh = () => this.reconcile(false);
  private reconcile(force: boolean, afterReset = false) {
    const cookie = consentCookie(this.options.environment);
    const state = this.consent;
    const withdrawal = values(document.cookie, cookie.name + "_out_at")[0];
    const accepted = state === "accepted";
    const acceptedAt = accepted ? acceptanceTime(cookie) : undefined;
    const changed = withdrawal !== this.previousWithdrawal || acceptedAt !== this.acceptedAt;
    if (!force && state === this.state && !changed) return;
    this.stop();
    const replaced = !force && changed && this.state === "accepted";
    if (!accepted || replaced) {
      this.pendingExceptions = [];
      if (this.state === "accepted") this.notifyFlags();
    }
    // A closed host can miss both a withdrawal (or expiry) and the next acceptance.
    // Invalidate its persisted identity before the SDK gets a chance to restore it.
    if (!accepted || !hasCurrentAcceptance(cookie, acceptedAt)) {
      clearAnalyticsStorage(cookie, this.key, this.options);
      if (accepted && acceptedAt) rememberAcceptance(cookie, acceptedAt);
    }
    if (!accepted && values(document.cookie, acceptanceName(cookie)).length)
      storeCookie({ ...cookie, name: acceptanceName(cookie) }, "");
    this.acceptedAt = acceptedAt;
    this.state = state;
    this.previousWithdrawal = withdrawal;
    const controller = new AbortController();
    this.controller = controller;
    void this.start(controller, afterReset);
    for (const listener of this.listeners) listener();
  }
  choose = (accepted: boolean) => {
    if (!this.enabled) return;
    if (!accepted) this.pendingExceptions = [];
    writeConsent(accepted ? "accepted" : "declined", consentCookie(this.options.environment));
    if (this.connected) this.refresh();
    this.channel?.postMessage("changed");
  };
  private async start(controller: AbortController, afterReset: boolean) {
    try {
      const sdk = await this.options.load();
      if (controller.signal.aborted) return;
      this.refresh();
      if (this.controller !== controller) return;
      const config = browserConfig(this.options, this.active, controller, this.acceptedAt);
      // PostHog patches history once per document. Router commits belong to the current instance.
      config.capture_pageview =
        this.viewedPath !== location.pathname || (this.active && !this.viewedWithConsent);
      sdk.init(this.key, config);
      this.sdk = sdk;
      this.unsubscribeFlags = sdk.onFeatureFlags(this.notifyFlags);
      if (this.user !== undefined && this.identityConflict(sdk, this.user)) {
        if (afterReset) this.stop();
        else this.forgetIdentity();
        return;
      }
      this.viewedPath = location.pathname;
      this.viewedWithConsent = this.active;
      for (const { error, properties } of this.pendingExceptions.splice(0))
        sdk.captureException(error, properties);
      this.identify();
      this.applyFlags();
      // onFeatureFlags publishes the next resolved values. An empty SDK would hide gated UI.
    } catch {
      /* Analytics must not interrupt app workflows. */
    }
  }
  pageChanged() {
    if (!this.sdk || this.viewedPath === location.pathname) return;
    this.viewedPath = location.pathname;
    this.sdk.capture("$pageview");
  }
  private stop() {
    this.controller?.abort();
    this.unsubscribeFlags?.();
    this.unsubscribeFlags = undefined;
    // shutdown flushes queued batches via sendBeacon, which ignores the aborted fetch signal.
    this.sdk?.set_config({ disable_beacon: true });
    void this.sdk?.shutdown().catch(() => undefined);
    this.sdk = undefined;
  }
  private identityConflict(sdk: BrowserSdk, user: User | null) {
    if (
      sdk.get_property("$user_state") === "identified" &&
      (!user || sdk.get_property("distinct_id") !== user.id)
    )
      return true;
    if (!this.active || !user) return false;
    // A sibling tab may have identified the anonymous device that this instance still holds.
    const stored = values(document.cookie, identityStorage(this.options, this.key).cookieName);
    if (!stored.length) return false;
    try {
      const current = JSON.parse(decodeURIComponent(stored[0])) as {
        distinct_id?: string;
        $user_state?: string;
      };
      return current.$user_state === "identified" && current.distinct_id !== user.id;
    } catch {
      return true;
    }
  }
  private forgetIdentity() {
    // SDK reset removes consent. Recreate it anonymously without extending the choice.
    this.stop();
    this.notifyFlags();
    clearAnalyticsStorage(consentCookie(this.options.environment), this.key, this.options);
    this.reconcile(true, true);
  }
  setUser(user: User | null) {
    if (user && !/^(?:lab:)?[a-zA-Z0-9_-]{1,256}$/.test(user.id)) user = null;
    const changed = this.user?.id !== user?.id;
    if (changed) {
      this.flags = undefined;
      if (this.user) this.pendingExceptions = [];
    }
    this.user = user;
    if (!this.sdk) return;
    if ((!user && changed) || this.identityConflict(this.sdk, user)) {
      this.forgetIdentity();
    } else this.identify();
  }
  private identify() {
    if (this.active && this.user)
      this.sdk?.identify(this.user.id, this.user.email ? { email: this.user.email } : undefined);
  }
  setFlagProperties(properties: FlagProperties) {
    this.flags = properties;
    this.applyFlags();
  }
  private applyFlags() {
    if (!this.sdk || !this.flags) return;
    const properties = flagPersonProperties({
      ...this.flags,
      email: this.active ? this.flags.email : undefined,
    });
    this.sdk.setPersonPropertiesForFlags(properties, true);
    if (this.active) this.sdk.setPersonProperties(properties);
  }
  isFeatureEnabled(flag: string) {
    return this.sdk?.isFeatureEnabled(flag);
  }
  capture<K extends keyof R & string>(event: K, properties: input<R[K]>) {
    this.send(event, properties);
  }
  private send(event: string, properties: unknown) {
    if (!this.sdk || !Object.hasOwn(this.options.events, event)) return;
    const parsed = this.options.events[event].safeParse(properties);
    if (parsed.success) {
      try {
        this.sdk.capture(event, parsed.data);
      } catch {
        /* The application command succeeded. */
      }
    }
  }
  captureException(error: unknown, properties?: Record<string, string>) {
    if (this.sdk) this.sdk.captureException(error, properties);
    else if (this.active) {
      this.pendingExceptions.push({ error, properties });
      if (this.pendingExceptions.length > 5) this.pendingExceptions.shift();
    }
  }
}
