import React from "react";
import { Modal, Pressable, View } from "react-native";
import { create } from "zustand";
import { Button } from "~/shared/ui/Button";
import type { ButtonVariant } from "~/shared/ui/Button";
import { Text } from "~/shared/ui/text";

interface AlertButton {
  text: string;
  onPress?: () => void;
  variant?: ButtonVariant;
}

interface AlertState {
  visible: boolean;
  title: string;
  message: string;
  buttons: AlertButton[];
  dismissible: boolean;
}

interface AlertOptions {
  /** Whether Back or a tap beside the message closes it. Defaults to true. */
  dismissible?: boolean;
}

interface AlertStore extends AlertState {
  show: (title: string, message: string, buttons?: AlertButton[], options?: AlertOptions) => void;
  hide: () => void;
}

export const useAlertStore = create<AlertStore>((set) => ({
  visible: false,
  title: "",
  message: "",
  buttons: [],
  dismissible: true,
  show: (title, message, buttons, options) =>
    set({
      visible: true,
      title,
      message,
      buttons: buttons ?? [{ text: "OK", variant: "primary" }],
      dismissible: options?.dismissible ?? true,
    }),
  hide: () => set({ visible: false, title: "", message: "", buttons: [] }),
}));

export function showAlert(
  title: string,
  message: string,
  buttons?: AlertButton[],
  options?: AlertOptions,
) {
  useAlertStore.getState().show(title, message, buttons, options);
}

export function AlertDialog() {
  const { visible, title, message, buttons, dismissible, hide } = useAlertStore();
  const close = dismissible ? hide : undefined;

  const handlePress = (button: AlertButton) => {
    hide();
    button.onPress?.();
  };

  return (
    <Modal
      visible={visible}
      transparent
      animationType="fade"
      statusBarTranslucent
      onRequestClose={close}
    >
      <Pressable
        testID="alert-backdrop"
        className="bg-brand-chrome/50 flex-1 items-center justify-center"
        onPress={close}
        accessible={false}
      >
        <Pressable
          className="bg-card w-[85%] max-w-sm rounded-xl p-4"
          accessible={false}
          onPress={(e) => e.stopPropagation()}
        >
          <Text
            accessibilityRole="header"
            className="text-card-foreground mb-2 text-left text-lg font-semibold"
          >
            {title}
          </Text>
          <Text className="text-card-foreground mb-4 text-left text-sm font-normal">{message}</Text>

          <View className="gap-3.5">
            {buttons.map((button, index) => {
              return (
                <Button
                  key={index}
                  title={button.text}
                  variant={button.variant}
                  onPress={() => handlePress(button)}
                />
              );
            })}
          </View>
        </Pressable>
      </Pressable>
    </Modal>
  );
}
