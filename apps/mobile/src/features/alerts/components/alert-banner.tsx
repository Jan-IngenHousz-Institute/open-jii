import { cva } from "class-variance-authority";
import { AlertTriangle, ArrowRight, Info, Sparkles, Wrench, X } from "lucide-react-native";
import React from "react";
import { Linking, Pressable, View } from "react-native";
import { CtfRichText } from "~/shared/ui/ctf-rich-text";
import { useThemeColors } from "~/shared/ui/hooks/use-theme-colors";
import { Text } from "~/shared/ui/text";
import { resolveExternalUrl } from "~/shared/utils/resolve-external-url";

import type { ComponentAlertFieldsFragment } from "@repo/cms";
import { getSeverity } from "@repo/cms/alert";

const bannerVariants = cva("overflow-hidden border-border border-b", {
  variants: {
    severity: {
      info: "bg-secondary",
      warning: "bg-status-stale",
      critical: "bg-destructive/10",
    },
  },
  defaultVariants: { severity: "info" },
});

const badgeVariants = cva(
  "h-7 w-7 shrink-0 items-center justify-center rounded-full border-foreground/10 border",
  {
    variants: {
      severity: {
        info: "bg-primary/10",
        warning: "bg-status-stale-foreground/15",
        critical: "bg-destructive/20",
      },
    },
    defaultVariants: { severity: "info" },
  },
);

const actionButtonVariants = cva(
  "shrink-0 flex-row items-center gap-1 rounded-lg px-3 py-1.5 active:opacity-80",
  {
    variants: {
      severity: {
        info: "bg-primary",
        warning: "bg-status-stale-foreground",
        critical: "bg-destructive",
      },
    },
    defaultVariants: { severity: "info" },
  },
);

const actionLabelVariants = cva("text-sm font-medium", {
  variants: {
    severity: {
      info: "text-primary-foreground",
      warning: "text-status-stale",
      critical: "text-destructive-foreground",
    },
  },
  defaultVariants: { severity: "info" },
});

const typeIcons: Partial<Record<string, React.ComponentType<{ size: number; color: string }>>> = {
  info: Info,
  degraded_service: AlertTriangle,
  maintenance: Wrench,
  new_feature: Sparkles,
};

export interface AlertBannerProps {
  alert: ComponentAlertFieldsFragment;
  onDismiss: () => void;
  topPadding?: number;
  /** App origin used to resolve a relative link url; full urls are opened as-is. */
  baseUrl?: string;
}

export function AlertBanner({ alert, onDismiss, topPadding = 0, baseUrl }: AlertBannerProps) {
  const severity = getSeverity(alert);
  const themeColors = useThemeColors();

  const actionIconColor = {
    info: themeColors.primaryForeground,
    warning: themeColors.statusStale,
    critical: themeColors.destructiveForeground,
  }[severity];

  const Icon = typeIcons[alert.type ?? ""] ?? null;
  const linkHref = alert.link?.url ? resolveExternalUrl(alert.link.url, baseUrl) : undefined;

  return (
    <View className={bannerVariants({ severity })}>
      <View
        className="flex-row items-center gap-3 px-4 py-2.5"
        style={topPadding > 0 ? { paddingTop: topPadding + 10 } : undefined}
      >
        {Icon && (
          <View className={badgeVariants({ severity })}>
            <Icon size={14} color={themeColors.foreground} />
          </View>
        )}

        <Text className="text-foreground flex-1 text-sm leading-5">
          {alert.title && <Text className="font-semibold">{alert.title}</Text>}
          {alert.title && alert.body?.json && <Text className="text-muted-foreground"> · </Text>}
          {alert.body?.json && (
            <CtfRichText json={alert.body.json} textClass="text-foreground" inline />
          )}
        </Text>

        {linkHref && alert.link?.label && (
          <Pressable
            className={actionButtonVariants({ severity })}
            onPress={() => void Linking.openURL(linkHref)}
          >
            <Text className={actionLabelVariants({ severity })}>{alert.link.label}</Text>
            <ArrowRight size={14} color={actionIconColor} />
          </Pressable>
        )}

        {alert.dismissible && (
          <Pressable
            onPress={onDismiss}
            hitSlop={12}
            accessibilityLabel="Dismiss alert"
            className="shrink-0 p-2"
          >
            <X size={16} color={themeColors.foreground} />
          </Pressable>
        )}
      </View>
    </View>
  );
}
