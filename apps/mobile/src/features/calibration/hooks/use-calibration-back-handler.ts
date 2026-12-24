import { useFocusEffect } from "expo-router";
import { useCallback, useRef } from "react";
import { BackHandler } from "react-native";

/** Android's back leaves a run the way its close button does, letting go of the sensor first. */
export function useCalibrationBackHandler(onBack: () => void): void {
  const onBackRef = useRef(onBack);
  onBackRef.current = onBack;

  useFocusEffect(
    useCallback(() => {
      const subscription = BackHandler.addEventListener("hardwareBackPress", () => {
        onBackRef.current();
        return true;
      });
      return () => subscription.remove();
    }, []),
  );
}
