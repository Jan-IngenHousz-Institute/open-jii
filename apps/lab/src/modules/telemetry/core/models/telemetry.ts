export type TelemetryKind = "ambit" | "ambyte" | "multispeq";
export interface TelemetryHealth {
  inputPresent?: boolean | null;
  batteryV?: number | null;
  sdIoLost?: boolean | null;
  storageBlocked?: boolean | null;
  publishRefused?: number | null;
  clockSuspect?: boolean | null;
}
export interface TelemetryObservation {
  kind: TelemetryKind;
  canonicalId: string;
  catalog: string;
  experimentId?: string | null;
  // Scoped latest fact, attached only to its matching catalog/time observation.
  lastExperimentId?: string | null;
  observedAt: string;
  firstSeenAt?: string;
  lastSeenAt: string | null;
  sampleName?: string | null;
  firmware?: string | null;
  firmwareObservedAt?: string;
  lastUserId?: string | null;
  latitude?: number | null;
  longitude?: number | null;
  health?: TelemetryHealth;
  healthObservedAt?: string;
  attachedSensorIds?: string[];
  attachmentsObservedAt?: string;
  qualityFault?: boolean | null;
  qualityObservedAt?: string;
  discoveryOnly?: boolean;
}
export interface TelemetryDailyCount {
  kind: TelemetryKind;
  canonicalId: string;
  catalog: string;
  day: string;
  samples: number;
}
export interface TelemetryBatch {
  sourceRefresh?: {
    refreshedAt: string;
    cutoff?: string;
    sourceWatermark: string | null;
    staleAfterMinutes: number;
  };
  observations: TelemetryObservation[];
  daily: TelemetryDailyCount[];
  invalidIdentityCount?: number;
  invalidTimestampCount?: number;
}
