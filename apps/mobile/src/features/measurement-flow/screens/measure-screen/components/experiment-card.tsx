import React from "react";
import { View } from "react-native";
import type { OfflineState } from "~/features/measurement-flow/hooks/use-experiments-flow-meta";
import { useTranslation } from "~/shared/i18n";
import { RowItem } from "~/shared/ui/RowItem";
import { Text } from "~/shared/ui/text";

import { OfflineStateTag } from "./offline-state-tag";

export interface ExperimentCardProps {
  id: string;
  title: string;
  description?: string;
  onPress: (id: string) => void;
  offline: OfflineState | "no-workbook";
  requiresDevice: boolean;
  questionsOnly: boolean;
  nodeCount: number;
  durationMin: number;
  recentCount?: number;
  isLast?: boolean;
}

function deviceNeedKey(requiresDevice: boolean, questionsOnly: boolean) {
  if (questionsOnly) return "questionsOnly";
  return requiresDevice ? "deviceRequired" : null;
}

export function ExperimentCard({
  id,
  title,
  description,
  onPress,
  offline,
  requiresDevice,
  questionsOnly,
  nodeCount,
  durationMin,
  recentCount = 0,
  isLast,
}: ExperimentCardProps) {
  const { t } = useTranslation("measurementFlow");
  const needKey = deviceNeedKey(requiresDevice, questionsOnly);
  const facts = [
    needKey ? t(`experimentSelection.tag.${needKey}`) : null,
    nodeCount > 0
      ? t("experimentSelection.meta.stepsAndDuration", { count: nodeCount, minutes: durationMin })
      : null,
    recentCount > 0 ? t("experimentSelection.recentThisWeek", { count: recentCount }) : null,
  ].filter(Boolean);

  return (
    <RowItem
      size="large"
      isLast={isLast}
      title={title}
      subtitle={description}
      onPress={() => onPress(id)}
      meta={
        <View className="gap-1">
          <OfflineStateTag state={offline} />
          {facts.length > 0 ? (
            <Text className="text-muted-foreground text-[13px] tabular-nums">
              {facts.join(" · ")}
            </Text>
          ) : null}
        </View>
      }
    />
  );
}
