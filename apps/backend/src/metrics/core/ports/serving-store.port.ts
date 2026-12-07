import type { Result } from "../../../common/utils/fp-utils";
import type { MetricsReads, ScopedDailyRow } from "./metrics-reads.port";

export const METRICS_SERVING_STORE_PORT = Symbol("METRICS_SERVING_STORE_PORT");

export interface ClientTotalsRow {
  clientId: string | null;
  measurements: number;
}

/** What moves with every row that arrives for an experiment from `since` on. */
export interface ChangeMarkRow {
  since: string;
  revision: string;
}

/** One experiment's own figures from the rows held now, each capture once. */
export interface ExperimentActivityRow {
  daily: ScopedDailyRow[];
  /** Distinct over the last 30 days, as the hourly views count them. */
  contributors: number;
  devices: number;
  /** The store's time as it read, to the microsecond in a fixed-width UTC form that orders as text. */
  readAt: string;
}

/**
 * The platform metrics from the serving store's metrics views, in the warehouse tables' rows. The
 * store counts families per publishing client, since a device's family is the registry's.
 */
export interface ServingStorePort extends Omit<MetricsReads, "getPublicFamilyTotals"> {
  /** False in an environment without a store, which reads from the warehouse instead. */
  isConfigured(): boolean;

  getClientTotals(): Promise<Result<ClientTotalsRow[]>>;

  /**
   * The experiment's change mark, counting the rows that arrived from `since`, a start an earlier
   * mark gave, or from its next start without one.
   */
  getExperimentChangeMark(
    experimentId: string,
    since: string | null,
  ): Promise<Result<ChangeMarkRow>>;

  /**
   * Runs `read` with the change mark reads it sends bound to `signal`: once that aborts, the store
   * stops those still running, and none is sent after. No other read of this port is bound.
   */
  readUntil<T>(signal: AbortSignal, read: () => Promise<T>): Promise<T>;

  /** The experiment's measurements on each of the last `days` dates, read through its own view. */
  getExperimentActivity(experimentId: string, days: number): Promise<Result<ExperimentActivityRow>>;
}
