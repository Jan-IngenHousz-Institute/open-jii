import React from "react";
import { Image, View } from "react-native";
import { useThemeColors } from "~/shared/ui/hooks/use-theme-colors";

import heads from "../../../../assets/barley/heads.webp";

export function BarleyEdge() {
  const colors = useThemeColors();
  return (
    <View pointerEvents="none" className="mt-6 h-32 overflow-hidden">
      <Image
        accessible={false}
        source={heads}
        resizeMode="stretch"
        fadeDuration={0}
        style={{ width: "100%", height: 162, tintColor: colors.primary }}
      />
    </View>
  );
}
