import React, { ReactNode } from "react";
import { Image, View } from "react-native";
import { themeFonts } from "~/shared/theme/tokens.generated";
import { cn } from "~/shared/ui/cn";
import { Text } from "~/shared/ui/text";

interface AvatarProps {
  uri?: string;
  initials?: string;
  size?: number;
  backgroundClassName?: string;
  textClassName?: string;
  icon?: ReactNode;
  className?: string;
}

export function Avatar({
  uri,
  initials,
  size = 36,
  backgroundClassName = "bg-secondary",
  textClassName = "text-secondary-foreground",
  icon,
  className,
}: AvatarProps) {
  const dimensionStyle = { width: size, height: size, borderRadius: size / 2 };

  const inner = (() => {
    if (uri) {
      return <Image source={{ uri }} style={{ width: size, height: size }} />;
    }
    if (icon) return icon;
    return (
      <Text
        className={cn("font-bold", textClassName)}
        style={{ fontFamily: themeFonts.bold, fontSize: Math.max(10, size * 0.4) }}
      >
        {initials ?? ""}
      </Text>
    );
  })();

  return (
    <View
      className={cn("items-center justify-center overflow-hidden", backgroundClassName, className)}
      style={dimensionStyle}
    >
      {inner}
    </View>
  );
}
