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
