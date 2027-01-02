import { cva } from "class-variance-authority";
import { useCameraPermissions } from "expo-camera";
import { CameraOff, ShieldAlert } from "lucide-react-native";
import React from "react";
import { ActivityIndicator, Linking, View } from "react-native";
import { useTranslation } from "~/shared/i18n";
import { Button } from "~/shared/ui/Button";
import { useThemeColors } from "~/shared/ui/hooks/use-theme-colors";
import { Text } from "~/shared/ui/text";

const iconBadgeVariants = cva("h-20 w-20 items-center justify-center rounded-full border", {
  variants: {
    permanentlyDenied: {
      false: "bg-primary/10 border-primary",
      true: "bg-destructive/10 border-destructive",
    },
  },
  defaultVariants: {
    permanentlyDenied: false,
  },
});

type PermissionState = ReturnType<typeof useCameraPermissions>[0];
type RequestPermission = ReturnType<typeof useCameraPermissions>[1];

export interface CameraPermissionStateProps {
  permission: PermissionState;
  requestPermission: RequestPermission;
}

export function useCameraPermission() {
  return useCameraPermissions();
}

export function CameraPermissionState({
  permission,
  requestPermission,
}: CameraPermissionStateProps) {
  const colors = useThemeColors();
  const { t } = useTranslation("common");

  if (!permission) {
    return (
      <View className="flex-1 items-center justify-center">
        <ActivityIndicator size="large" color={colors.foreground} />
      </View>
    );
  }

  const permanentlyDenied = !permission.canAskAgain || permission.status === "denied";

  return (
    <View className="flex-1 items-center justify-center gap-6 px-8">
      <View className={iconBadgeVariants({ permanentlyDenied })}>
        {permanentlyDenied ? (
          <ShieldAlert size={40} color={colors.destructive} />
        ) : (
          <CameraOff size={40} color={colors.primary} />
        )}
      </View>

      <View className="items-center gap-2">
        <Text className="text-foreground text-xl font-semibold">
          {permanentlyDenied
            ? t("common:cameraPermission.deniedTitle")
            : t("common:cameraPermission.requiredTitle")}
        </Text>
        <Text className="text-muted-foreground text-center text-sm leading-5">
          {permanentlyDenied
            ? t("common:cameraPermission.deniedMessage")
            : t("common:cameraPermission.requiredMessage")}
        </Text>
      </View>

      {!permanentlyDenied ? (
        <Button
          onPress={requestPermission}
          title={t("common:cameraPermission.grant")}
          variant="primary"
        />
      ) : (
        <Button
          onPress={() => Linking.openSettings()}
          title={t("common:cameraPermission.openSettings")}
          variant="secondary"
        />
      )}
    </View>
  );
}
