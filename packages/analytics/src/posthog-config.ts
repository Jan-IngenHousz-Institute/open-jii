/**
 * PostHog configuration types and utilities
 */
import { redactRequestUrl } from "./redact-url.ts";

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
  session_recording?: PostHogSessionRecordingConfig;
  [key: string]: unknown;
}

/** The part of a recorded network request this package reads: `name` is its URL. */
export interface RecordedNetworkRequest {
  name: string;
}

export interface PostHogSessionRecordingConfig {
  maskCapturedNetworkRequestFn?: <T extends RecordedNetworkRequest>(request: T) => T;
  [key: string]: unknown;
}

/**
 * Replay records every request's URL as it was sent, and the personal-data masking covers only
 * the page addresses, so the unsubscribe token is taken out of each request here.
 */
const maskRecordedRequest = <T extends RecordedNetworkRequest>(request: T): T => ({
  ...request,
  name: redactRequestUrl(request.name),
});

/** The `service` property every app puts on its events, so one project can tell them apart. */
export type PostHogService = "web" | "backend" | "mobile" | "lab";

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
    // The unsubscribe page carries a credential in its query string; PostHog records the URL.
    mask_personal_data_properties: true,
    custom_personal_data_properties: ["token"],
    debug: false, // Set to true for debugging PostHog issues
    ...options,
    session_recording: {
      maskCapturedNetworkRequestFn: maskRecordedRequest,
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
