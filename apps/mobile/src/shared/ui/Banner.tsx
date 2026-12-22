import { cva } from "class-variance-authority";
import { X } from "lucide-react-native";
import React, { ReactNode } from "react";
import { Pressable, View } from "react-native";
import { Button } from "~/shared/ui/Button";
import { cn } from "~/shared/ui/cn";
import { useThemeColors } from "~/shared/ui/hooks/use-theme-colors";
import { Text } from "~/shared/ui/text";

export type BannerVariant = "warning" | "brand" | "info";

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

const bannerVariants = cva("flex-row items-center py-2", {
  variants: {
    variant: {
      warning: "",
      brand: "",
      info: "",
    },
  },
});

const bannerTitleVariants = cva("font-semibold text-[15px]", {
  variants: {
    variant: {
      warning: "text-status-stale-foreground",
      brand: "text-secondary-foreground",
      info: "text-foreground",
    },
  },
});

const bannerBodyVariants = cva("mt-0.5 text-[13px]", {
  variants: {
    variant: {
      warning: "text-status-stale-foreground",
      brand: "text-muted-foreground",
      info: "text-muted-foreground",
    },
  },
});

export function Banner({
  title,
  body,
  actionLabel,
  onAction,
  variant = "warning",
  icon,
  onDismiss,
  className,
}: BannerProps) {
  const { mutedForeground } = useThemeColors();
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
          <X size={16} color={mutedForeground} />
        </Pressable>
      ) : null}
    </View>
  );
}
