import React, { ReactNode } from "react";
import { Image, View } from "react-native";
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
  // Round is a person. Something with a stand-in icon is an experiment or an organization.
  const dimensionStyle = { width: size, height: size, borderRadius: icon ? 12 : size / 2 };

  const inner = (() => {
    if (uri) {
      return <Image source={{ uri }} style={{ width: size, height: size }} />;
    }
    if (icon) return icon;
    return (
      <Text
        className={cn("font-semibold", textClassName)}
        style={{ fontSize: Math.max(10, size * 0.4) }}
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
