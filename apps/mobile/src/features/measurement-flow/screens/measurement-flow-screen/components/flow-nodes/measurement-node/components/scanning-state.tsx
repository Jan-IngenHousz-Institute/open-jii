import React, { useEffect, useState } from "react";
import { useWindowDimensions, View } from "react-native";
import type { DeviceScanState } from "~/features/connection/hooks/use-multi-scanner";
import type { DeviceCommandProgress } from "~/features/connection/services/device-command-executor";
import { useTranslation } from "~/shared/i18n";
import { cn } from "~/shared/ui/cn";
import { Text } from "~/shared/ui/text";

import { StepTitle } from "../../../step-page";
import { DeviceScanProgressList } from "./device-scan-progress-list";
import { TimeLine } from "./time-line";

interface ScanningStateProps {
  protocolName?: string;
  /** Per-device round state; more than one entry switches to the multi-scan list. */
  deviceStates?: DeviceScanState[];
  /** Live transfer progress of the in-flight command, if any. */
  progress?: DeviceCommandProgress;
  /** Epoch ms the scan started, drives the elapsed-time readout. */
  scanStartedAt?: number;
  /** Protocol pauses for a physical open/close of the clamp (par_led gates). */
  requiresInteraction?: boolean;
}

const ROOMY_HEIGHT = 520;

/** Format a duration as `m:ss`, or `Ns` under a minute. */
function formatDuration(ms: number): string {
  // Floor (not round) so the clock never reads ahead of the real elapsed time.
  const totalSeconds = Math.max(0, Math.floor(ms / 1000));
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;
  if (minutes === 0) return `${seconds}s`;
  return `${minutes}:${String(seconds).padStart(2, "0")}`;
}

/** MultispeQ is silent until transfer. Keep elapsed time independent of the schedule. */
export function ScanningState(props: ScanningStateProps) {
  const starts = props.deviceStates?.flatMap((d) => (d.startedAt ? [d.startedAt] : [])) ?? [];
  const start = starts.length ? Math.min(...starts) : props.scanStartedAt;
  return <ScanningStateView key={start} {...props} scanStartedAt={start} />;
}

function ScanningStateView({
  protocolName,
  deviceStates,
  progress,
  scanStartedAt,
  requiresInteraction,
}: ScanningStateProps) {
  const { t } = useTranslation("measurementFlow");
  const { height, fontScale } = useWindowDimensions();
  const isMultiDevice = (deviceStates?.length ?? 0) > 1;

  // Tick once a second so the elapsed clock advances even while the device is
  // silent, the timer, not a device event, is what proves liveness here.
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!scanStartedAt) return;
    const id = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(id);
  }, [scanStartedAt]);

  const active = deviceStates?.filter((d) => d.status === "scanning") ?? [];
  // A device that finished in an earlier round has no start in this one.
  const round = deviceStates?.filter((d) => d.status === "scanning" || d.startedAt) ?? [];
  const elapsedMs = scanStartedAt ? Math.max(0, now - scanStartedAt) : 0;
  const plans = active.flatMap((d) => (d.timing ? [d.timing] : []));
  // One device with an unknown wait makes the end of the round unknown.
  const isTimeKnown = active.length > 0 && active.every((d) => d.timing && !d.timing.partial);
  const totalMs = isTimeKnown ? Math.max(...round.map((d) => d.timing?.totalMs ?? 0)) : 0;
  const isReceiving = active.some((d) => d.receiving) || progress?.phase === "receiving";
  // The MultispeQ stays silent until the protocol finishes, so until the final
  // reply lands the only honest status is "measuring"; it flips to "receiving"
  // the instant the result burst arrives.
  const activityLabel = isReceiving
    ? t("measurementFlow:measurementNode.scanning.receiving")
    : t("measurementFlow:measurementNode.scanning.measuring");

  // Minutes, a list of devices, or a small phone with large text leave less room for the clock.
  const isSmallClock = elapsedMs >= 60_000 || isMultiDevice || height / fontScale < ROOMY_HEIGHT;

  return (
    <View className="grow">
      <StepTitle accessibilityLiveRegion="polite">
        {isMultiDevice
          ? t("measurementFlow:measurementNode.multiScan.scanningOnCount", {
              count: deviceStates?.length,
            })
          : activityLabel}
      </StepTitle>
      {protocolName && (
        <Text className="text-muted-foreground pt-1 text-[18px]">{protocolName}</Text>
      )}

      {/* Interactive protocols pause for the user to open/close the clamp. The
          device gives no app-visible signal when it is waiting, so tell the user
          up front to follow the device's own prompts. */}
      {(requiresInteraction === true || plans.some((p) => p.clamp)) && (
        <View className="gap-1 pt-4">
          <Text className="text-foreground text-[18px] font-semibold">
            {t("measurementFlow:measurementNode.scanning.interactionTitle")}
          </Text>
          <Text className="text-foreground text-[16px] leading-[23px]">
            {t("measurementFlow:measurementNode.scanning.interactionHint")}
          </Text>
        </View>
      )}

      {/* Total elapsed, the primary, always-visible clock. Tabular figures so
          the width doesn't jitter as the digits tick. */}
      <View className={cn("justify-center py-4", !isMultiDevice && "grow")}>
        <Text
          className={cn(
            "text-foreground font-bold tabular-nums",
            isSmallClock
              ? "text-[104px] leading-[116px] tracking-[-4px]"
              : "text-[168px] leading-[184px] tracking-[-8px]",
          )}
          numberOfLines={1}
          adjustsFontSizeToFit
          maxFontSizeMultiplier={1.2}
        >
          {formatDuration(elapsedMs)}
        </Text>
        {totalMs > 0 && (
          <TimeLine
            elapsedMs={elapsedMs}
            totalMs={totalMs}
            accessibilityLabel={t("measurementFlow:measurementNode.scanning.elapsedOfEstimate", {
              elapsed: formatDuration(elapsedMs),
              estimate: formatDuration(Math.ceil(totalMs / 1000) * 1000),
            })}
          />
        )}
      </View>

      {isMultiDevice && (
        <Text className="text-foreground text-[18px] font-medium" accessibilityLiveRegion="polite">
          {activityLabel}
        </Text>
      )}

      {isMultiDevice && deviceStates ? (
        <View className="grow pb-3">
          <DeviceScanProgressList deviceStates={deviceStates} now={now} />
        </View>
      ) : null}
    </View>
  );
}
