import { cva } from "class-variance-authority";
import React, { ReactNode } from "react";
import { View } from "react-native";
import { cn } from "~/shared/ui/cn";
import { Text } from "~/shared/ui/text";

export type TagVariant =
  | "default"
  | "sensor"
  | "questions"
  | "both"
  | "queued"
  | "synced"
  | "failed";

interface TagProps {
  children: ReactNode;
  variant?: TagVariant;
  size?: "sm" | "md";
  icon?: ReactNode;
  className?: string;
}

const tagVariants = cva("flex-row items-center rounded-md", {
  variants: {
    variant: {
      default: "bg-muted",
      sensor: "bg-secondary",
      questions: "bg-status-published",
      both: "bg-status-featured",
      queued: "bg-status-stale",
      synced: "bg-status-active",
      failed: "bg-destructive/15",
    },
    size: {
      sm: "px-2 py-0.5",
      md: "px-2.5 py-1",
    },
  },
});

const tagTextVariants = cva("font-semibold", {
  variants: {
    variant: {
      default: "text-muted-foreground",
      sensor: "text-secondary-foreground",
      questions: "text-status-published-foreground",
      both: "text-status-featured-foreground",
      queued: "text-status-stale-foreground",
      synced: "text-status-active-foreground",
      failed: "text-destructive",
    },
    size: {
      sm: "text-[11px]",
      md: "text-[13px]",
    },
  },
});

export function Tag({ children, variant = "default", size = "sm", icon, className }: TagProps) {
  return (
    <View className={cn(tagVariants({ variant, size }), className)}>
      {icon ? <View className="mr-1">{icon}</View> : null}
      <Text className={tagTextVariants({ variant, size })}>{children}</Text>
    </View>
  );
}
