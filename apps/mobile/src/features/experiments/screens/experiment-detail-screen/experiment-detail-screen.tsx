import { useLocalSearchParams, useNavigation } from "expo-router";
import { Archive } from "lucide-react-native";
import { DateTime } from "luxon";
import React, { useLayoutEffect, useState } from "react";
import { ActivityIndicator, Pressable, ScrollView, View } from "react-native";
import { ExperimentJoinCta } from "~/features/experiments/components/experiment-join-cta";
import { ExperimentMembershipTag } from "~/features/experiments/components/experiment-membership-tag";
import { ExperimentOpenOnWebButton } from "~/features/experiments/components/experiment-open-on-web-button";
import { ExperimentStartAction } from "~/features/experiments/components/experiment-start-action";
import { ExperimentUnavailable } from "~/features/experiments/components/experiment-unavailable";
import { useExperimentAccess } from "~/features/experiments/hooks/use-experiment-access";
import { useListedExperiment } from "~/features/experiments/hooks/use-listed-experiment";
import { useExperimentMeasurementsOnPhone } from "~/features/recent-measurements/hooks/use-all-measurements";
import { ExperimentReadings } from "~/shared/composition/experiment-readings";
import { useTranslation } from "~/shared/i18n";
import { luxonLocale } from "~/shared/i18n/luxon-locale";
import { Banner } from "~/shared/ui/Banner";
import { Button } from "~/shared/ui/Button";
import { TabBar } from "~/shared/ui/TabBar";
import { Tag } from "~/shared/ui/Tag";
import { experimentStatusLabelKey } from "~/shared/ui/experiment-status-label";
import { useThemeColors } from "~/shared/ui/hooks/use-theme-colors";
import { PageFooter } from "~/shared/ui/page-footer";
import { Text } from "~/shared/ui/text";
import { ellipsize } from "~/shared/utils/ellipsize";
import { extractTextFromHTML } from "~/shared/utils/extract-text-from-html";

const DESCRIPTION_PREVIEW_LENGTH = 220;

type ExperimentTab = "overview" | "readings";

export function ExperimentDetailScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const navigation = useNavigation();
  const themeColors = useThemeColors();
  const { t, i18n } = useTranslation(["common", "experiments"]);
  const [isDescriptionExpanded, setIsDescriptionExpanded] = useState(false);
  const [activeTab, setActiveTab] = useState<ExperimentTab>("overview");
  const access = useExperimentAccess(id);
  const { isPaused, error, isUnavailable, refetch } = access;
  const listed = useListedExperiment(id);
  const experiment = access.experiment ?? listed;
  const membershipStatus = access.membershipStatus ?? listed?.membershipStatus;
  const { measurements, isError: isReadError } = useExperimentMeasurementsOnPhone(id);

  useLayoutEffect(() => {
    navigation.setOptions({ title: experiment?.name ?? t("experiments:detail.title") });
  }, [navigation, experiment?.name, t]);

  // A definitive refusal is a dead end. It outranks cached data; every other
  // failure keeps it, so the experiment stays readable offline.
  if (isUnavailable) {
    return <ExperimentUnavailable />;
  }

  // Nothing cached and the read did not land: errored, or paused before the
  // network, which carries no error and would otherwise spin forever.
  if (!experiment && (error || isPaused)) {
    return (
      <View className="flex-1 items-center gap-3 px-6 py-16">
        <Text className="text-destructive text-center">
          {t(isPaused && !error ? "experiments:detail.offline" : "experiments:detail.loadFailed")}
        </Text>
        <Button title={t("common:retry")} onPress={() => void refetch()} variant="secondary" />
      </View>
    );
  }

  if (!experiment || !membershipStatus) {
    return (
      <View className="flex-1 items-center py-16">
        <ActivityIndicator size="large" color={themeColors.primary} />
      </View>
    );
  }

  const isArchived = experiment.status === "archived";
  const isMember = membershipStatus === "member";
  // Someone who left keeps the readings they took, so they can still find them.
  const hasReadings = isMember || isReadError || measurements.length > 0;
  const statusKey = experimentStatusLabelKey(experiment.status);

  const owner = [experiment.ownerFirstName, experiment.ownerLastName]
    .filter(Boolean)
    .join(" ")
    .trim();
  const subtitle = [
    experiment.organizationName,
    owner.length > 0 ? t("experiments:detail.by", { name: owner }) : null,
  ]
    .filter(Boolean)
    .join(" · ");

  const createdAt = DateTime.fromISO(experiment.createdAt).setLocale(luxonLocale(i18n.language));
  const since = createdAt.isValid ? createdAt.toFormat("LLLL yyyy") : null;

  const hasCollaborators = typeof experiment.membersCount === "number";

  // Authored in web's rich-text editor, so it arrives as HTML.
  const description = experiment.description
    ? extractTextFromHTML(experiment.description).trim()
    : "";
  const isDescriptionTruncated = description.length > DESCRIPTION_PREVIEW_LENGTH;

  const overview = (
    <ScrollView
      className="flex-1"
      contentContainerStyle={{ paddingHorizontal: 22, paddingVertical: 12 }}
    >
      <View className="flex-row items-center justify-between gap-3">
        <View className="flex-1 flex-row flex-wrap items-center gap-3">
          <ExperimentMembershipTag membershipStatus={membershipStatus} />
          {statusKey ? <Tag>{t(statusKey)}</Tag> : null}
        </View>
        <ExperimentOpenOnWebButton
          experimentId={experiment.id}
          color={themeColors.foreground}
          size={22}
        />
      </View>
      <Text accessibilityRole="header" className="text-foreground mt-1 text-3xl font-semibold">
        {experiment.name}
      </Text>
      {subtitle ? <Text className="text-muted-foreground mt-1 text-base">{subtitle}</Text> : null}

      <Text className="text-foreground mt-6 text-base leading-6">
        {description.length > 0
          ? isDescriptionExpanded
            ? description
            : ellipsize(description, DESCRIPTION_PREVIEW_LENGTH)
          : t("experiments:detail.noDescription")}
      </Text>
      {isDescriptionTruncated ? (
        <Pressable
          onPress={() => setIsDescriptionExpanded((expanded) => !expanded)}
          accessibilityRole="button"
          className="min-h-12 justify-center active:opacity-60"
        >
          <Text className="text-primary text-base font-medium">
            {t(
              isDescriptionExpanded ? "experiments:detail.showLess" : "experiments:detail.showMore",
            )}
          </Text>
        </Pressable>
      ) : null}

      {hasCollaborators ? (
        <View className="border-border mt-5 flex-row flex-wrap items-center justify-between gap-2 border-t pt-4">
          <Text className="text-muted-foreground text-base">
            {t("experiments:detail.collaboratorsLabel")}
          </Text>
          <Text className="text-foreground text-base">{experiment.membersCount}</Text>
        </View>
      ) : null}

      {since ? (
        <View className="border-border mt-5 flex-row flex-wrap items-center justify-between gap-2 border-t pt-4">
          <Text className="text-muted-foreground text-base">{t("experiments:detail.since")}</Text>
          <Text className="text-foreground text-base">{since}</Text>
        </View>
      ) : null}
    </ScrollView>
  );

  return (
    <View className="bg-background flex-1">
      {hasReadings ? (
        <View className="px-[22px] pt-2">
          <TabBar<ExperimentTab>
            tabs={[
              { key: "overview", label: t("experiments:detail.tabs.overview") },
              { key: "readings", label: t("experiments:detail.tabs.readings") },
            ]}
            activeTab={activeTab}
            onTabChange={setActiveTab}
            variant="underline"
          />
        </View>
      ) : null}

      <View className="flex-1">
        {hasReadings && activeTab === "readings" ? (
          <ExperimentReadings experimentId={experiment.id} experimentName={experiment.name} />
        ) : (
          overview
        )}
      </View>

      <PageFooter>
        {isArchived ? (
          <Banner
            variant="warning"
            title={t("experiments:detail.archived")}
            icon={<Archive size={18} color={themeColors.statusStaleForeground} />}
          />
        ) : membershipStatus === "member" ? (
          <ExperimentStartAction experiment={experiment} />
        ) : (
          <ExperimentJoinCta
            id={experiment.id}
            name={experiment.name}
            membershipStatus={membershipStatus}
            onRefreshAccess={refetch}
          />
        )}
      </PageFooter>
    </View>
  );
}

export default ExperimentDetailScreen;
