import { useQuery } from "@tanstack/react-query";
import { useKeepAwake } from "expo-keep-awake";
import { useRouter } from "expo-router";
import React, { useRef, useState } from "react";
import { ActivityIndicator, ScrollView, TouchableOpacity, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useCalibrationBackHandler } from "~/features/calibration/hooks/use-calibration-back-handler";
import type { CalibrationRunTarget } from "~/features/calibration/hooks/use-calibration-run";
import { useCalibrationRun } from "~/features/calibration/hooks/use-calibration-run";
import { orpc } from "~/shared/api/orpc";
import { useTranslation } from "~/shared/i18n";
import { themeFonts } from "~/shared/theme/tokens.generated";
import { useIsOnline } from "~/shared/ui/hooks/use-is-online";
import { useThemeColors } from "~/shared/ui/hooks/use-theme-colors";
import { Text } from "~/shared/ui/text";

import type { DeviceCalibration } from "@repo/api/domains/iot/calibration/iot-calibration.schema";

import { CalibrationCloseButton } from "./calibration-close-button";
import { CalibrationProgress } from "./calibration-progress";
import { CalibrationPrompt } from "./calibration-prompt";
import { CalibrationReview } from "./calibration-review";
import { CalibrationSessionEnd } from "./calibration-session-end";
import { CalibrationStart } from "./calibration-start";
import { CalibrationWriteConfirm } from "./calibration-write-confirm";

interface CalibrationRunBodyProps {
  target: CalibrationRunTarget;
  definitionName: string;
}

export function CalibrationRunBody({ target, definitionName }: CalibrationRunBodyProps) {
  useKeepAwake();
  const { t } = useTranslation("calibration");
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const themeColors = useThemeColors();
  const { data: online } = useIsOnline();
  const run = useCalibrationRun(target);
  const { session, capture } = run;
  const [hasStarted, setHasStarted] = useState(false);
  const isClosingRef = useRef(false);
  const active = useQuery(
    orpc.iot.getActiveDeviceCalibration.queryOptions({
      input: { deviceId: target.sensor.id },
      refetchOnMount: true,
    }),
  );
  // An answer cached before this run may have been replaced since, so it says nothing about now.
  const isInForceKnown = active.isSuccess && active.isFetchedAfterMount;

  const isOnline = online === true;
  const isWriteOpen = session.phase === "writing" || session.phase === "checking";
  const isClosingWrite = session.isClosing && isWriteOpen;
  const isRunningOnSensor = session.phase === "capturing" || session.phase === "checking";
  const sensorName = target.sensor.name ?? target.sensor.serialNumber;

  function start() {
    setHasStarted(true);
    void run.start();
  }

  // Closing waits for the sensor or a write, and a second press meanwhile must not go back twice.
  function close() {
    if (isClosingRef.current) return;
    isClosingRef.current = true;
    void run.leave().then(leaveScreen);
  }

  /** A run whose end has something to tell stays there until it is closed again. */
  function leaveScreen(hasToTell: boolean) {
    if (hasToTell) {
      isClosingRef.current = false;
    } else {
      router.back();
    }
  }

  useCalibrationBackHandler(close);

  function approve(runId: string) {
    void run.approve(runId);
  }

  function reject(runId: string) {
    void run.reject(runId);
  }

  function write(calibration: DeviceCalibration) {
    void run.write(calibration);
  }

  function retryReport() {
    void run.retryReport();
  }

  function retrySubmit() {
    void run.retrySubmit();
  }

  function renderPhase() {
    if (!hasStarted) {
      return <CalibrationStart isOnline={isOnline} onStart={start} />;
    }

    switch (session.phase) {
      case "capturing":
      case "checking":
        return (
          <View className="gap-4">
            {session.phase === "checking" ? (
              <Text className="text-foreground text-[15px] font-bold">{t("run.checking")}</Text>
            ) : null}
            <CalibrationProgress events={capture.events} />
            <CalibrationPrompt request={capture.operator.pending} />
          </View>
        );
      case "recording":
      case "writing":
        return (
          <View className="items-center gap-3 py-10">
            <ActivityIndicator size="large" color={themeColors.primary} />
            <Text className="text-muted-foreground text-center">{t(`run.${session.phase}`)}</Text>
          </View>
        );
      case "reviewing":
        return session.run === null ? null : (
          <CalibrationReview
            run={session.run}
            active={isInForceKnown ? active.data : undefined}
            isDeciding={run.isDeciding}
            decisionFailure={session.decisionFailure}
            onApprove={approve}
            onReject={reject}
          />
        );
      case "confirming":
        return session.calibration === null ? null : (
          <CalibrationWriteConfirm
            calibration={session.calibration}
            sensor={target.sensor}
            family={target.family}
            reportedSerial={target.reportedSerial}
            isConnected={target.executor !== undefined}
            obstacle={session.writeObstacle}
            onWrite={write}
            onNotNow={run.leaveUnwritten}
          />
        );
      case "ended":
        return (
          <CalibrationSessionEnd
            state={session}
            onRetryReport={retryReport}
            onRetrySubmit={retrySubmit}
            onWriteAgain={run.writeAgain}
          />
        );
    }
  }

  return (
    <View className="bg-background flex-1" style={{ paddingTop: insets.top }}>
      <View className="flex-row items-center justify-between px-2 pb-1">
        <CalibrationCloseButton onPress={close} />
        {hasStarted && isRunningOnSensor ? (
          <TouchableOpacity onPress={capture.stop} hitSlop={8} className="px-3 py-2">
            <Text className="text-destructive text-[14px] font-bold">{t("run.stop")}</Text>
          </TouchableOpacity>
        ) : null}
      </View>
      <ScrollView
        className="flex-1"
        contentContainerStyle={{ padding: 16, paddingBottom: insets.bottom + 32, gap: 16 }}
        keyboardShouldPersistTaps="handled"
      >
        <View>
          <Text className="text-foreground" style={{ fontFamily: themeFonts.bold, fontSize: 20 }}>
            {t("run.heading", { definition: definitionName, version: run.version.version })}
          </Text>
          <Text className="text-muted-foreground mt-1 text-[13px]">
            {t("run.sensor", { name: sensorName, serial: target.sensor.serialNumber })}
          </Text>
        </View>
        {capture.mayStillBeOn ? (
          <Text className="text-destructive text-[14px]">
            {t("run.mayStillBeOn", { name: sensorName })}
          </Text>
        ) : null}
        {isClosingWrite ? (
          <Text className="text-foreground text-[14px]">{t("run.closingWrite")}</Text>
        ) : null}
        {renderPhase()}
      </ScrollView>
    </View>
  );
}
