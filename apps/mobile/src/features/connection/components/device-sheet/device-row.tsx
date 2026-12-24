import React, { ReactNode } from "react";
import { View, useWindowDimensions } from "react-native";
import { Text } from "~/shared/ui/text";

interface DeviceRowProps {
  icon: ReactNode;
  title: string;
  subtitle?: string;
  action?: ReactNode;
}

/** One device. The action moves below the name when large text leaves no room beside it. */
export function DeviceRow({ icon, title, subtitle, action }: DeviceRowProps) {
  const { fontScale } = useWindowDimensions();
  return (
    <View className="flex-row flex-wrap items-center gap-x-4 gap-y-2">
      {icon}
      <View className="flex-1" style={{ minWidth: 110 * fontScale }}>
        <Text className="text-foreground text-[16px] font-medium">{title}</Text>
        {subtitle ? (
          <Text className="text-muted-foreground mt-0.5 text-[13px]">{subtitle}</Text>
        ) : null}
      </View>
      {action ? <View className="ml-auto">{action}</View> : null}
    </View>
  );
}
