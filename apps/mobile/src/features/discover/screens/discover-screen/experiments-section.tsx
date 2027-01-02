import { useInfiniteQuery } from "@tanstack/react-query";
import { router } from "expo-router";
import { KeyRound } from "lucide-react-native";
import React from "react";
import { useSession } from "~/features/auth/hooks/use-session";
import { DiscoverExperimentRow } from "~/features/discover/components/discover-experiment-row";
import { useJoinCodeEntrySheet } from "~/features/experiments/hooks/use-join-code-entry-sheet";
import { experimentDirectoryQuery } from "~/shared/api/directory-queries";
import { useTranslation } from "~/shared/i18n";
import { RowItem } from "~/shared/ui/RowItem";
import { useThemeColors } from "~/shared/ui/hooks/use-theme-colors";

import { DiscoverResults } from "./discover-results";
import type { DiscoverSectionProps } from "./discover-results";

function openExperiment(id: string) {
  router.push({ pathname: "/discover/[id]", params: { id } });
}

export function ExperimentsSection(props: DiscoverSectionProps) {
  const colors = useThemeColors();
  const { t } = useTranslation("discover");
  const { open, sheet } = useJoinCodeEntrySheet();
  const { user } = useSession();
  const query = useInfiniteQuery(experimentDirectoryQuery(user?.id, props.search));

  return (
    <DiscoverResults
      {...props}
      namespace="discover"
      query={query}
      header={
        <>
          <RowItem
            icon={<KeyRound size={22} color={colors.primary} />}
            title={t("haveCode")}
            subtitle={t("haveCodeHint")}
            onPress={open}
          />
          {sheet}
        </>
      }
      renderRow={(experiment, isLast) => (
        <DiscoverExperimentRow experiment={experiment} isLast={isLast} onPress={openExperiment} />
      )}
    />
  );
}
