import React from "react";
import { useTranslation } from "~/shared/i18n";
import { RowItem } from "~/shared/ui/RowItem";
import { experimentStatusLabelKey } from "~/shared/ui/experiment-status-label";
import { Text } from "~/shared/ui/text";

import type { ExperimentListItem } from "@repo/api/domains/experiment/experiment.schema";

interface DiscoverExperimentRowProps {
  experiment: ExperimentListItem;
  isLast?: boolean;
  onPress: (id: string) => void;
}

export function DiscoverExperimentRow({ experiment, isLast, onPress }: DiscoverExperimentRowProps) {
  const { t } = useTranslation(["discover", "experiments"]);

  const statusKey = experimentStatusLabelKey(experiment.status);
  const meta = [
    statusKey ? t(statusKey) : null,
    experiment.organizationName,
    typeof experiment.membersCount === "number"
      ? t("discover:collaborators", { count: experiment.membersCount })
      : null,
  ]
    .filter(Boolean)
    .join(" · ");

  const state =
    experiment.membershipStatus === "member"
      ? { text: t("experiments:membership.joined"), className: "text-primary font-semibold" }
      : experiment.membershipStatus === "pending_request"
        ? {
            text: t("experiments:membership.requested"),
            className: "text-status-stale-foreground font-semibold",
          }
        : null;

  return (
    <RowItem
      title={experiment.name}
      titleLines={2}
      isLast={isLast}
      subtitle={
        <>
          {state ? <Text className={state.className}>{state.text}</Text> : null}
          {state && meta ? " · " : null}
          {meta}
        </>
      }
      onPress={() => onPress(experiment.id)}
    />
  );
}
