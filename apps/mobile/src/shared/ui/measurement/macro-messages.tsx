import { clsx } from "clsx";
import { AlertCircle, Info, AlertTriangle } from "lucide-react-native";
import React from "react";
import { View } from "react-native";
import { useTranslation } from "~/shared/i18n";
import type { MacroMessageGroup } from "~/shared/measurements/macro-output";
import { useThemeColors } from "~/shared/ui/hooks/use-theme-colors";
import { Text } from "~/shared/ui/text";

interface MacroMessagesProps {
  messages: MacroMessageGroup[];
}

export function MacroMessages({ messages }: MacroMessagesProps) {
  const { t } = useTranslation("measurementFlow");

  if (!messages || messages.length === 0) {
    return null;
  }

  const allMessages = messages.flatMap((msg) => [
    ...(msg.danger ?? []).map((text) => ({ type: "danger" as const, text })),
    ...(msg.warning ?? []).map((text) => ({ type: "warning" as const, text })),
    ...(msg.info ?? []).map((text) => ({ type: "info" as const, text })),
  ]);

  if (allMessages.length === 0) {
    return null;
  }

  const dangerMessages = allMessages.filter((m) => m.type === "danger");
  const warningMessages = allMessages.filter((m) => m.type === "warning");
  const infoMessages = allMessages.filter((m) => m.type === "info");

  return (
    <View className="gap-3">
      <MessageGroup tone="danger" title={t("measurementFlow:result.messages.criticalIssues")}>
        {dangerMessages}
      </MessageGroup>
      <MessageGroup tone="warning" title={t("measurementFlow:result.messages.warnings")}>
        {warningMessages}
      </MessageGroup>
      <MessageGroup tone="info" title={t("measurementFlow:result.messages.information")}>
        {infoMessages}
      </MessageGroup>
    </View>
  );
}

const TONES = {
  danger: {
    Icon: AlertCircle,
    color: "destructive",
    box: "border-destructive bg-destructive/10",
    text: "text-foreground",
  },
  warning: {
    Icon: AlertTriangle,
    color: "statusStaleForeground",
    box: "border-status-stale-foreground bg-status-stale",
    text: "text-status-stale-foreground",
  },
  info: {
    Icon: Info,
    color: "statusPublishedForeground",
    box: "border-status-published-foreground bg-status-published",
    text: "text-status-published-foreground",
  },
} as const;

interface MessageGroupProps {
  tone: keyof typeof TONES;
  title: string;
  children: { text: string }[];
}

function MessageGroup({ tone, title, children }: MessageGroupProps) {
  const colors = useThemeColors();
  const { Icon, color, box, text } = TONES[tone];
  if (children.length === 0) return null;

  return (
    <View className={clsx("rounded-lg border-l-4 p-4", box)}>
      <View className="mb-2 flex-row items-center gap-2">
        <Icon size={20} color={colors[color]} />
        <Text className={clsx("text-base font-semibold", text)}>{title}</Text>
      </View>
      <View className="gap-1.5">
        {children.map((message, index) => (
          <View key={index} className="flex-row gap-2">
            <Text className={text}>•</Text>
            <Text className={clsx("flex-1 text-sm leading-5", text)}>{message.text}</Text>
          </View>
        ))}
      </View>
    </View>
  );
}
