import { cva } from "class-variance-authority";
import { TouchableOpacity, ActivityIndicator, View } from "react-native";
import { useThemeColors } from "~/shared/ui/hooks/use-theme-colors";
import { Text } from "~/shared/ui/text";

const bigActionButton = cva("mt-6 w-full items-center justify-center rounded-full py-6 shadow-lg", {
  variants: {
    disabled: {
      true: "bg-muted",
      false: "bg-primary active:opacity-80",
    },
  },
});

const buttonText = cva("text-2xl font-bold", {
  variants: {
    disabled: {
      true: "text-muted-foreground",
      false: "text-primary-foreground",
    },
  },
});

export function BigActionButton({ onPress, text, disabled = false, loading = false }) {
  const colors = useThemeColors();
  const isDisabled = disabled || loading;

  return (
    <TouchableOpacity
      onPress={onPress}
      className={bigActionButton({ disabled: isDisabled })}
      disabled={isDisabled}
    >
      <View style={{ height: 30 }} className="items-center justify-center">
        {loading ? (
          <ActivityIndicator size="small" color={colors.mutedForeground} />
        ) : (
          <Text className={buttonText({ disabled: isDisabled })}>{text}</Text>
        )}
      </View>
    </TouchableOpacity>
  );
}
