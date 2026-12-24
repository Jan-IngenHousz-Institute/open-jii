import type { FeatureFlagKey, FlagUser } from "@repo/analytics";

/**
 * Injection token for the Analytics port
 */
export const ANALYTICS_PORT = Symbol("ANALYTICS_PORT");

/**
 * Port for feature flag checking and error tracking in the iot domain
 */
export interface AnalyticsPort {
  /**
   * Check if a feature flag is enabled
   * @param flagKey - The feature flag key to check
   * @param user - The signed-in user the flag is evaluated for
   * @returns Whether the flag is enabled
   */
  isFeatureFlagEnabled(flagKey: FeatureFlagKey, user: FlagUser): Promise<boolean>;

  /**
   * Report an error that points at a bug to error tracking, for work outside a request
   * @param properties - What identifies the failure, such as the operation and error code
   */
  reportError(error: unknown, properties: Record<string, unknown>): void;
}
