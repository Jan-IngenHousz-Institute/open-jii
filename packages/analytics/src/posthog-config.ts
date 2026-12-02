/**
 * PostHog configuration types and utilities
 */
import { redactRequestUrl } from "./redact-url.ts";

const privateQueryParameters = [
  "token",
  "callbackUrl",
  "sig",
  "exp",
  "ba_iat",
  "ba_param",
  "ba_pl",
  "client_id",
  "redirect_uri",
  "response_type",
  "scope",
  "state",
  "resource",
  "code_challenge",
  "code_challenge_method",
  "nonce",
  "prompt",
  "request",
  "request_uri",
  "display",
  "ui_locales",
  "max_age",
  "acr_values",
  "login_hint",
  "id_token_hint",
  "claims",
  "dpop_jkt",
];

/**
 * PostHog configuration interface (subset of actual PostHogConfig)
 * This avoids direct dependency on posthog-js types
 */
export interface PostHogConfig {
  api_host?: string;
  ui_host?: string;
  person_profiles?: "always" | "never" | "identified_only";
  capture_pageview?: boolean;
  capture_pageleave?: boolean;
  capture_exceptions?: boolean;
  capture_dead_clicks?: boolean;
  debug?: boolean;
  custom_personal_data_properties?: string[];
  session_recording?: PostHogSessionRecordingConfig;
  [key: string]: unknown;
}

/** The part of a recorded network request this package reads: `name` is its URL. */
export interface RecordedNetworkRequest {
  name: string;
  requestBody?: string | null;
  responseBody?: string | null;
  requestHeaders?: unknown;
  responseHeaders?: unknown;
}

export interface PostHogSessionRecordingConfig {
  maskCapturedNetworkRequestFn?: <T extends RecordedNetworkRequest>(request: T) => T;
  [key: string]: unknown;
}

const maskRecordedRequest = <T extends RecordedNetworkRequest>(request: T): T => {
  const name = redactRequestUrl(request.name);
  const page = typeof window === "undefined" ? "" : window.location.href;
  const authRequest =
    /\/api\/v1\/auth\/(?:oauth2|sign-in|passkey\/verify-authentication)(?:[/?#]|$)/.test(name);
  if (authRequest || name !== request.name || page !== redactRequestUrl(page)) {
    const masked = { ...request, name };
    delete masked.requestBody;
    delete masked.responseBody;
    delete masked.requestHeaders;
    delete masked.responseHeaders;
    return masked;
  }
  return request;
};

/** The `service` property every app puts on its events, so one project can tell them apart. */
export type PostHogService = "web" | "backend" | "mobile";

/**
 * PostHog configuration interface for environment variables
 */
export interface PostHogEnvConfig {
  POSTHOG_KEY?: string;
  POSTHOG_HOST?: string;
}

/**
 * Create PostHog client configuration for browser
 * @param apiHost - The host for API requests (can be a reverse proxy path like '/ingest')
 * @param uiHost - The PostHog UI host for toolbar/links (e.g., 'https://eu.posthog.com')
 * @param options - Additional PostHog configuration options
 */
export function createPostHogClientConfig(
  apiHost: string,
  uiHost: string,
  options?: Partial<PostHogConfig>,
): Partial<PostHogConfig> {
  return {
    api_host: apiHost,
    ui_host: uiHost,
    person_profiles: "identified_only",
    capture_pageview: true,
    capture_pageleave: true,
    capture_exceptions: true,
    // Off in code, so a PostHog project setting cannot turn it back on: its observer adds work to
    // every click.
    capture_dead_clicks: false,
    mask_personal_data_properties: true,
    custom_personal_data_properties: privateQueryParameters,
    get_current_url: redactRequestUrl,
    disable_capture_url_hashes: true,
    debug: false, // Set to true for debugging PostHog issues
    ...options,
    session_recording: {
      maskCapturedNetworkRequestFn: maskRecordedRequest,
      maskAttributeFn: (_name: string, value: string) => redactRequestUrl(value),
      ...options?.session_recording,
    },
  };
}

/**
 * A `before_send` for a build that runs on a developer's machine: flags still load, but no event,
 * error or replay leaves it, since every environment shares one PostHog project.
 */
export function dropEveryEvent(): null {
  return null;
}

/** The part of a posthog-node event that a `before_send` reads and changes. */
export interface ServerEvent {
  event: string;
  distinctId?: string;
  properties?: Record<string, unknown>;
}

/**
 * PostHog server configuration for Node.js
 */
export interface PostHogServerConfig {
  host: string;
  flushAt?: number; // Batch events before sending
  flushInterval?: number; // Flush interval in milliseconds
  // Reports an uncaught exception, flushes, then exits as Node would have.
  enableExceptionAutocapture?: boolean;
  // Adjusts, or drops by returning null, each event before it is queued.
  before_send?: (event: ServerEvent | null) => ServerEvent | null;
}

/**
 * Create PostHog server configuration
 */
export function createPostHogServerConfig(
  host: string,
  options?: Partial<PostHogServerConfig>,
): PostHogServerConfig {
  return {
    host,
    flushAt: options?.flushAt ?? 20,
    flushInterval: options?.flushInterval ?? 10000,
    enableExceptionAutocapture: options?.enableExceptionAutocapture ?? false,
    before_send: options?.before_send,
  };
}
