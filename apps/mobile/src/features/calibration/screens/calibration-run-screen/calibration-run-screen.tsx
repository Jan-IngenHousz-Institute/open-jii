import { useLocalSearchParams } from "expo-router";
import React, { useState } from "react";
import { useScannerCommandExecutorStore } from "~/features/connection/stores/use-scanner-command-executor-store";
import { useTranslation } from "~/shared/i18n";
import { Text } from "~/shared/ui/text";

import { CalibrationRunNotice } from "./components/calibration-run-notice";
import { CalibrationRunSetup } from "./components/calibration-run-setup";

/** Full screen, like the measurement flow: a run holds the sensor until it ends. */
export function CalibrationRunScreen() {
  const { connectionId, deviceId, definitionId } = useLocalSearchParams<{
    connectionId: string;
    deviceId: string;
    definitionId: string;
  }>();
  const { t } = useTranslation("calibration");
  const entry = useScannerCommandExecutorStore((s) => s.executors.get(connectionId));
  // Held from the first render, so a sensor unplugged mid-run still has a run that says so.
  const [device] = useState(entry?.device);
  const [identity] = useState(entry?.identity);

  if (device === undefined) {
    return (
      <CalibrationRunNotice>
        <Text className="text-muted-foreground text-center">{t("run.sensorGone")}</Text>
      </CalibrationRunNotice>
    );
  }

  return (
    <CalibrationRunSetup
      device={device}
      identity={identity}
      deviceId={deviceId}
      definitionId={definitionId}
    />
  );
}
