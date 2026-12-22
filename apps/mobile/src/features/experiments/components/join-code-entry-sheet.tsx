import { router } from "expo-router";
import { ScanQrCode } from "lucide-react-native";
import React, { useState } from "react";
import { formatJoinCodeInput, parseJoinCodeInput } from "~/features/experiments/domain/join-code";
import { useTranslation } from "~/shared/i18n";
import { themeFonts } from "~/shared/theme/tokens.generated";
import { Button } from "~/shared/ui/Button";
import { Input } from "~/shared/ui/Input";
import { useThemeColors } from "~/shared/ui/hooks/use-theme-colors";
import { QRScannerModal } from "~/shared/ui/qr-scanner/qr-scanner-modal";
import { Sheet } from "~/shared/ui/sheet";

interface JoinCodeEntrySheetProps {
  visible: boolean;
  onClose: () => void;
}

export function JoinCodeEntrySheet({ visible, onClose }: JoinCodeEntrySheetProps) {
  const themeColors = useThemeColors();
  const { t } = useTranslation(["common", "experiments"]);
  const [value, setValue] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [isScanning, setIsScanning] = useState(false);

  const openCode = (raw: string, invalidMessage: string) => {
    const code = parseJoinCodeInput(raw);
    if (!code) {
      setError(invalidMessage);
      return;
    }
    setError(null);
    setValue("");
    onClose();
    router.push({ pathname: "/join/[code]", params: { code } });
  };

  return (
    <>
      <Sheet
        visible={visible}
        onClose={onClose}
        title={t("experiments:joinCode.enterTitle")}
        description={t("experiments:joinCode.enterHint")}
      >
        <Input
          asBottomSheet
          value={value}
          // OTPInput is digit-only, so the code gets a plain field. It groups the code only once it
          // is complete: rewriting the text between two quick keystrokes makes Android drop a letter.
          onChangeText={(raw) => {
            setValue(parseJoinCodeInput(raw) ? formatJoinCodeInput(raw) : raw);
            setError(null);
          }}
          placeholder={t("experiments:joinCode.placeholder")}
          accessibilityLabel={t("experiments:joinCode.label")}
          autoCapitalize="characters"
          autoCorrect={false}
          autoComplete="off"
          error={error ?? undefined}
          containerStyle={{ marginBottom: 0 }}
          style={{ fontFamily: themeFonts.mono, letterSpacing: 2 }}
        />
        <Button
          title={t("experiments:joinCode.continue")}
          onPress={() => openCode(value, t("experiments:joinCode.invalid"))}
          isDisabled={value.length === 0}
        />
        <Button
          title={t("experiments:joinCode.scan")}
          accessibilityLabel={t("experiments:joinCode.scan")}
          onPress={() => setIsScanning(true)}
          variant="secondary"
          icon={<ScanQrCode size={18} color={themeColors.foreground} />}
        />
        <Button title={t("common:cancel")} onPress={onClose} variant="quiet" />
      </Sheet>

      <QRScannerModal
        visible={isScanning}
        onClose={() => setIsScanning(false)}
        onScanned={(data) => openCode(data, t("experiments:joinCode.invalidQr"))}
      />
    </>
  );
}
