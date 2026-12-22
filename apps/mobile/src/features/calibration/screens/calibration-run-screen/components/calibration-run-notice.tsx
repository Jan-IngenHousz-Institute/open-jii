import { useRouter } from "expo-router";
import React from "react";
import { View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { CalibrationCloseButton } from "./calibration-close-button";

interface CalibrationRunNoticeProps {
  children: React.ReactNode;
}

/** The run screen before a run can start, which the operator can still close. */
export function CalibrationRunNotice({ children }: CalibrationRunNoticeProps) {
  const router = useRouter();
  const insets = useSafeAreaInsets();

  function close() {
    router.back();
  }

  return (
    <View className="bg-background flex-1" style={{ paddingTop: insets.top }}>
      <View className="flex-row px-2 pb-1">
        <CalibrationCloseButton onPress={close} />
      </View>
      <View className="flex-1 items-center justify-center px-6">{children}</View>
    </View>
  );
}
