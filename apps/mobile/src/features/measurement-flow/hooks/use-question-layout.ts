import { useSyncExternalStore } from "react";
import { Keyboard, useWindowDimensions } from "react-native";

function subscribeToKeyboard(onChange: () => void) {
  const show = Keyboard.addListener("keyboardDidShow", onChange);
  const hide = Keyboard.addListener("keyboardDidHide", onChange);
  return () => {
    show.remove();
    hide.remove();
  };
}

function keyboardHeight() {
  return Keyboard.metrics()?.height ?? 0;
}

export function useQuestionLayout() {
  const { width, height } = useWindowDimensions();
  const keyboard = useSyncExternalStore(subscribeToKeyboard, keyboardHeight);
  // A short landscape window has room for two phone-sized panes. With a
  // docked keyboard, reserve the last few rows for the input and its results.
  const compact = width >= 600 && height < 500;
  return { width, compact, typing: compact && keyboard > 0 && height - keyboard < 300 };
}
