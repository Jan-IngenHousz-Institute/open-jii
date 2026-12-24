import { cva } from "class-variance-authority";
import { X } from "lucide-react-native";
import React, { ReactNode } from "react";
import { Pressable, View } from "react-native";
import { Button } from "~/shared/ui/Button";
import { cn } from "~/shared/ui/cn";
import { useThemeColors } from "~/shared/ui/hooks/use-theme-colors";
import { Text } from "~/shared/ui/text";

export type BannerVariant = "yellow" | "mint" | "info";

interface BannerProps {
  title: string;
  body?: string;
  actionLabel?: string;
  onAction?: () => void;
  variant?: BannerVariant;
  icon?: ReactNode;
  onDismiss?: () => void;
  className?: string;
}

const bannerVariants = cva("flex-row items-start rounded-xl border p-4", {
  variants: {
    variant: {
      yellow: "bg-status-stale border-status-stale-foreground/20",
      mint: "bg-secondary border-border",
      info: "bg-status-published border-status-published-foreground/30",
    },
  },
});

const bannerTitleVariants = cva("font-bold text-[15px]", {
  variants: {
    variant: {
      yellow: "text-status-stale-foreground",
      mint: "text-secondary-foreground",
      info: "text-status-published-foreground",
    },
  },
});

const bannerBodyVariants = cva("mt-0.5 text-[13px]", {
  variants: {
    variant: {
      yellow: "text-status-stale-foreground",
      mint: "text-muted-foreground",
      info: "text-status-published-foreground/80",
    },
  },
});

export function Banner({
  title,
  body,
  actionLabel,
  onAction,
  variant = "yellow",
  icon,
  onDismiss,
  className,
}: BannerProps) {
  const colors = useThemeColors();
  return (
    <View className={cn(bannerVariants({ variant }), className)}>
      {icon ? <View className="mr-3 mt-0.5">{icon}</View> : null}
      <View className="flex-1">
        <Text className={bannerTitleVariants({ variant })}>{title}</Text>
        {body ? <Text className={bannerBodyVariants({ variant })}>{body}</Text> : null}
      </View>
      {actionLabel && onAction ? (
        <View className="ml-3">
          <Button title={actionLabel} onPress={onAction} variant="primary" size="sm" />
        </View>
      ) : null}
      {onDismiss ? (
        <Pressable onPress={onDismiss} className="ml-2 p-1" hitSlop={8}>
          <X size={16} color={colors.mutedForeground} />
        </Pressable>
      ) : null}
    </View>
  );
}
