import { cva } from "class-variance-authority";
import React, { ReactNode } from "react";
import { View } from "react-native";
import { cn } from "~/shared/ui/cn";
import { Text } from "~/shared/ui/text";

export type TagVariant = "default" | "sensor" | "queued" | "synced" | "failed";

/** A state in words. The color and the icon carry it, not a filled label. */
interface TagProps {
  children: ReactNode;
  variant?: TagVariant;
  size?: "sm" | "md";
  icon?: ReactNode;
  className?: string;
}

const tagTextVariants = cva("font-semibold", {
  variants: {
    variant: {
      default: "text-muted-foreground",
      sensor: "text-primary",
      queued: "text-status-stale-foreground",
      synced: "text-status-active-foreground",
      failed: "text-destructive",
    },
    size: {
      sm: "text-[13px]",
      md: "text-[15px]",
    },
  },
});

export function Tag({ children, variant = "default", size = "sm", icon, className }: TagProps) {
  return (
    <View className={cn("flex-row items-center", className)}>
      {icon ? <View className="mr-1">{icon}</View> : null}
      <Text className={tagTextVariants({ variant, size })}>{children}</Text>
    </View>
  );
}
