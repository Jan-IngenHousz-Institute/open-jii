import { cva } from "class-variance-authority";
import { CameraView } from "expo-camera";
import { Info, X } from "lucide-react-native";
import React, { useRef } from "react";
import { Modal, StyleSheet, TouchableOpacity, useWindowDimensions, View } from "react-native";
import { useTranslation } from "~/shared/i18n";
import { createLogger } from "~/shared/observability/logger";
import { useThemeColors } from "~/shared/ui/hooks/use-theme-colors";
import { Text } from "~/shared/ui/text";

import { CameraPermissionState, useCameraPermission } from "./camera-permission-state";

const log = createLogger("qr-scanner");

const closeButtonVariants = cva("absolute right-5 top-14 z-10 rounded-full p-2", {
  variants: {
    cameraActive: {
      true: "border border-brand-chrome-foreground/20 bg-brand-chrome/70",
      false: "bg-brand-chrome/50",
    },
  },
  defaultVariants: {
    cameraActive: false,
  },
});

interface QRScannerModalProps {
  visible: boolean;
  onClose: () => void;
  onScanned: (data: string) => void;
  showMatchNote?: boolean;
}

export function QRScannerModal({
  visible,
  onClose,
  onScanned,
  showMatchNote,
}: QRScannerModalProps) {
  const [permission, requestPermission] = useCameraPermission();
  const colors = useThemeColors();
  const { t } = useTranslation("common");
  const { width, height } = useWindowDimensions();
  // Reserve space above and below the square for the prompt and match note
  // even when a phone is sideways. The mask and corners must shrink together.
  const frameSize = Math.max(80, Math.min(288, width - 32, height - 192));

  // scanned is a guard for double-fires during a single visibility cycle, not
  // a value that drives render. Reset synchronously when visible transitions
  // false → true (React's recommended "reset state on prop change" pattern).
  const scannedRef = useRef(false);
  const prevVisibleRef = useRef(visible);
  if (prevVisibleRef.current !== visible) {
    if (visible) scannedRef.current = false;
    prevVisibleRef.current = visible;
  }

  const handleBarcodeScanned = ({ data }: { data: string }) => {
    if (scannedRef.current) return;
    scannedRef.current = true;
    log.info("scan successful", { bytes: data.length });
    onScanned(data);
    onClose();
  };

  const renderContent = () => {
    if (!permission?.granted) {
      return (
        <CameraPermissionState permission={permission} requestPermission={requestPermission} />
      );
    }

    // Camera + overlay
    return (
      <View className="flex-1">
        <CameraView
          style={StyleSheet.absoluteFill}
          facing="back"
          barcodeScannerSettings={{ barcodeTypes: ["qr"] }}
          onBarcodeScanned={handleBarcodeScanned}
        />

        {/* Scrim — dims everything outside the scan window */}
        <View className="absolute inset-0" pointerEvents="none">
          <View className="bg-brand-chrome/50 flex-1" />
          <View className="flex-row" style={{ height: frameSize }}>
            <View className="bg-brand-chrome/50 flex-1" />
            <View style={{ width: frameSize }} />
            <View className="bg-brand-chrome/50 flex-1" />
          </View>
          <View className="bg-brand-chrome/50 flex-1" />
        </View>

        {/* Viewfinder corners */}
        <View className="absolute inset-0 items-center justify-center" pointerEvents="none">
          <View style={{ width: frameSize, height: frameSize }}>
            <View
              className="absolute left-0 top-0 h-10 w-10 border-l-4 border-t-4"
              style={{ borderColor: colors.brandChromeForeground }}
            />
            <View
              className="absolute right-0 top-0 h-10 w-10 border-r-4 border-t-4"
              style={{ borderColor: colors.brandChromeForeground }}
            />
            <View
              className="absolute bottom-0 left-0 h-10 w-10 border-b-4 border-l-4"
              style={{ borderColor: colors.brandChromeForeground }}
            />
            <View
              className="absolute bottom-0 right-0 h-10 w-10 border-b-4 border-r-4"
              style={{ borderColor: colors.brandChromeForeground }}
            />
          </View>
        </View>

        <View
          pointerEvents="none"
          className="absolute self-center"
          style={{ top: Math.max(0, (height - frameSize) / 2 - 50) }}
        >
          <View className="border-brand-chrome-foreground/20 bg-brand-chrome/70 rounded-full border px-5 py-2.5">
            <Text className="text-brand-chrome-foreground text-sm font-medium">
              {t("common:qrScanner.alignPrompt")}
            </Text>
          </View>
        </View>

        {/* Optional note below */}
        {showMatchNote && (
          <View
            pointerEvents="none"
            className="border-brand-chrome-foreground/20 bg-brand-chrome/70 absolute bottom-10 mx-10 flex-row items-center gap-2.5 rounded-xl border px-4 py-3"
          >
            <Info size={18} color={colors.brandChromeForeground} />
            <Text className="text-brand-chrome-foreground flex-1 text-xs leading-5">
              {t("common:qrScanner.matchNote")}
            </Text>
          </View>
        )}
      </View>
    );
  };

  return (
    <Modal visible={visible} animationType="slide" statusBarTranslucent onRequestClose={onClose}>
      <View className="bg-background flex-1">
        <TouchableOpacity
          className={closeButtonVariants({ cameraActive: !!permission?.granted })}
          onPress={onClose}
        >
          <X size={24} color={colors.brandChromeForeground} />
        </TouchableOpacity>

        {renderContent()}
      </View>
    </Modal>
  );
}
