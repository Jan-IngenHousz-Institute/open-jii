import { HardHat, User } from "lucide-react-native";
import { View } from "react-native";
import type { ColorValue } from "react-native";
import { useIsDevelopment } from "~/shared/device/use-is-development";
import { useThemeColors } from "~/shared/ui/hooks/use-theme-colors";
import { Text } from "~/shared/ui/text";

interface Props {
  size: number;
  color: ColorValue;
}

export function DevIndicator({ size, color, focused }: Props & { focused?: boolean }) {
  const colors = useThemeColors();
  const isDevelopment = useIsDevelopment();

  if (!isDevelopment) {
    return <User size={size} color={color} />;
  }

  const devColor = focused ? colors.statusStaleForeground : colors.mutedForeground;

  return (
    <View style={{ width: size, height: size }} className="items-center justify-center">
      <HardHat size={size} color={devColor} strokeWidth={2.5} />

      <View
        style={{
          bottom: -size * 0.1,
          right: -size * 0.1,
          backgroundColor: devColor,
        }}
        className="border-muted absolute rounded-[3px] border-[1.5px] px-[3px]"
      >
        <Text style={{ fontSize: size * 0.25 }} className="text-muted font-bold">
          DEV
        </Text>
      </View>
    </View>
  );
}
