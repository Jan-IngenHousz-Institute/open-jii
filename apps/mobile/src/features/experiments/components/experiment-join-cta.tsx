import { Clock } from "lucide-react-native";
import React, { useEffect, useRef, useState } from "react";
import { Pressable, View } from "react-native";
import { ExperimentJoinRequestSheet } from "~/features/experiments/components/experiment-join-request-sheet";
import { useCancelMyExperimentJoinRequest } from "~/features/experiments/hooks/use-cancel-my-experiment-join-request";
import { useJoinCodeEntrySheet } from "~/features/experiments/hooks/use-join-code-entry-sheet";
import { useMyExperimentJoinRequest } from "~/features/experiments/hooks/use-my-experiment-join-request";
import { useTranslation } from "~/shared/i18n";
import { showAlert } from "~/shared/ui/AlertDialog";
import { Banner } from "~/shared/ui/Banner";
import { Button } from "~/shared/ui/Button";
import { useIsOnline } from "~/shared/ui/hooks/use-is-online";
import { useThemeColors } from "~/shared/ui/hooks/use-theme-colors";
import { Text } from "~/shared/ui/text";

import type { ExperimentMembershipStatus } from "@repo/api/domains/experiment/experiment.schema";

interface ExperimentJoinCtaProps {
  id: string;
  name: string;
  membershipStatus: Exclude<ExperimentMembershipStatus, "member">;
  /** Called when the pending request turns out to have been decided elsewhere. */
  onRefreshAccess: () => void;
}

/** The ways into an experiment for someone who is not in it yet. */
export function ExperimentJoinCta({
  id,
  name,
  membershipStatus,
  onRefreshAccess,
}: ExperimentJoinCtaProps) {
  const { t } = useTranslation(["common", "experiments"]);
  const { statusStaleForeground } = useThemeColors();
  const { data: online } = useIsOnline();
  const isOffline = online === false;
  const [isRequesting, setIsRequesting] = useState(false);
  const joinCodeSheet = useJoinCodeEntrySheet();
  const isPending = membershipStatus === "pending_request";
  const { requestId, isNone } = useMyExperimentJoinRequest(id, { enabled: isPending });
  const { cancelRequest, isPending: isCancelling } = useCancelMyExperimentJoinRequest();

  // The request was decided while this screen was open: ask for the real state
  // rather than leaving a Cancel button with nothing to cancel. Once per
  // experiment, so a server that keeps answering 404 cannot spin the read.
  const refreshedFor = useRef<string | null>(null);
  useEffect(() => {
    if (!isPending || !isNone || refreshedFor.current === id) return;
    refreshedFor.current = id;
    onRefreshAccess();
  }, [isPending, isNone, id, onRefreshAccess]);

  if (isPending) {
    const confirmCancel = () => {
      if (!requestId) return;
      showAlert(
        t("experiments:join.cancelConfirmTitle"),
        t("experiments:join.cancelConfirmBody", { name }),
        [
          {
            text: t("experiments:join.cancel"),
            variant: "destructive",
            onPress: () => cancelRequest({ id, requestId }),
          },
          { text: t("common:cancel"), variant: "quiet" },
        ],
      );
    };

    return (
      <View className="gap-2">
        <Banner
          variant="warning"
          title={t("experiments:join.pending")}
          icon={<Clock size={18} color={statusStaleForeground} />}
        />
        <Button
          title={t("experiments:join.cancel")}
          onPress={confirmCancel}
          variant="secondary"
          isDisabled={isOffline || isCancelling || !requestId}
          isLoading={isCancelling}
        />
        {isOffline ? (
          <Text className="text-muted-foreground text-center text-[12px]">
            {t("experiments:join.offlineHint")}
          </Text>
        ) : null}
      </View>
    );
  }

  return (
    <View className="gap-2">
      <Button
        title={t("experiments:join.cta")}
        onPress={() => setIsRequesting(true)}
        isDisabled={isOffline}
      />
      {isOffline ? (
        <Text className="text-muted-foreground text-center text-[12px]">
          {t("experiments:join.offlineHint")}
        </Text>
      ) : null}
      <Pressable
        onPress={joinCodeSheet.open}
        accessibilityRole="button"
        className="items-center py-2 active:opacity-60"
      >
        <Text className="text-primary text-[13px]">{t("experiments:join.haveCode")}</Text>
      </Pressable>
      <ExperimentJoinRequestSheet
        visible={isRequesting}
        onClose={() => setIsRequesting(false)}
        experimentId={id}
        experimentName={name}
      />
      {joinCodeSheet.sheet}
    </View>
  );
}
