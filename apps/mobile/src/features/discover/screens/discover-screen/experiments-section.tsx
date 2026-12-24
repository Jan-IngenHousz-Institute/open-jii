import { useInfiniteQuery } from "@tanstack/react-query";
import { router } from "expo-router";
import { KeyRound } from "lucide-react-native";
import React from "react";
import { useSession } from "~/features/auth/hooks/use-session";
import { DiscoverExperimentRow } from "~/features/discover/components/discover-experiment-row";
import { useJoinCodeEntrySheet } from "~/features/experiments/hooks/use-join-code-entry-sheet";
import { experimentDirectoryQuery } from "~/shared/api/directory-queries";
import { useTranslation } from "~/shared/i18n";
import { Card } from "~/shared/ui/Card";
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
          <Card padded={false} style={{ marginTop: 10 }}>
            <RowItem
              icon={<KeyRound size={18} color={colors.secondaryForeground} />}
              iconBackgroundClassName="bg-secondary"
              title={t("haveCode")}
              subtitle={t("haveCodeHint")}
              onPress={open}
              isLast
            />
          </Card>
          {sheet}
        </>
      }
      renderItem={({ item }) => (
        <DiscoverExperimentRow experiment={item} onPress={openExperiment} />
      )}
    />
  );
}
