import { ActivityIndicator } from "react-native";
import { useThemeColors } from "~/shared/ui/hooks/use-theme-colors";
import { Text } from "~/shared/ui/text";

import { JSONViewer } from "./json-viewer";

export function ResultView({ isScanning, scanResult }) {
  const colors = useThemeColors();
  if (isScanning) {
    return <ActivityIndicator size="large" color={colors.primary} />;
  }
  if (scanResult) {
    return <JSONViewer data={scanResult} />;
  }

  return <Text className="text-muted-foreground text-center">Scan result will appear here</Text>;
}
