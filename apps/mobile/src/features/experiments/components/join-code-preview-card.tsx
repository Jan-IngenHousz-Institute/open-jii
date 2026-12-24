import { DateTime } from "luxon";
import React from "react";
import { View } from "react-native";
import { ExperimentMembershipTag } from "~/features/experiments/components/experiment-membership-tag";
import { useTranslation } from "~/shared/i18n";
import { luxonLocale } from "~/shared/i18n/luxon-locale";
import { Button } from "~/shared/ui/Button";
import { Text } from "~/shared/ui/text";
import { extractTextFromHTML } from "~/shared/utils/extract-text-from-html";

import type { JoinCodePreview } from "@repo/api/domains/experiment/join-codes/experiment-join-codes.schema";
import { formatJoinCode } from "@repo/api/domains/experiment/join-codes/experiment-join-codes.schema";

export const DETAIL_ROW_CLASS =
  "border-border mt-4 flex-row flex-wrap items-center justify-between gap-x-3 border-t pt-4";

interface JoinCodePreviewCardProps {
  code: string;
  preview: JoinCodePreview;
  onJoin: () => void;
  onOpen: () => void;
  isJoining: boolean;
  isOffline: boolean;
}

export function JoinCodePreviewCard({
  code,
  preview,
  onJoin,
  onOpen,
  isJoining,
  isOffline,
}: JoinCodePreviewCardProps) {
  const { t, i18n } = useTranslation(["common", "experiments"]);

  const { experiment, membershipStatus, expiresAt } = preview;
  const isMember = membershipStatus === "member";

  const expiry = expiresAt
    ? DateTime.fromISO(expiresAt).setLocale(luxonLocale(i18n.language))
    : undefined;
  const validity =
    expiry?.isValid === true ? expiry.toFormat("d LLL yyyy") : t("experiments:joinCode.noExpiry");

  // Authored in web's rich-text editor, so it arrives as HTML.
  const description = experiment.description
    ? extractTextFromHTML(experiment.description).trim()
    : "";

  return (
    <View>
      <View className="flex-row items-center gap-3">
        <View className="min-w-0 flex-1">
          <View className="flex-row items-center gap-2">
            <Text
              className="text-foreground min-w-0 shrink text-3xl font-semibold"
              numberOfLines={2}
            >
              {experiment.name}
            </Text>
            <View className="shrink-0">
              <ExperimentMembershipTag membershipStatus={membershipStatus} />
            </View>
          </View>
          {experiment.organizationName ? (
            <Text className="text-muted-foreground mt-0.5 text-[12.5px]">
              {experiment.organizationName}
            </Text>
          ) : null}
        </View>
      </View>

      {description.length > 0 ? (
        <Text className="text-foreground mt-5 text-base leading-6">{description}</Text>
      ) : null}

      <View className={DETAIL_ROW_CLASS}>
        <Text className="text-muted-foreground text-base">
          {t("experiments:joinCode.codeLabel")}
        </Text>
        <Text className="text-foreground text-base font-semibold tracking-[2px]">
          {formatJoinCode(code)}
        </Text>
      </View>

      <View className={DETAIL_ROW_CLASS}>
        <Text className="text-muted-foreground text-base">
          {t("experiments:joinCode.validUntil")}
        </Text>
        <Text className="text-foreground text-base">{validity}</Text>
      </View>

      <View className={DETAIL_ROW_CLASS}>
        <Text className="text-muted-foreground text-base">
          {t("experiments:joinCode.accessLevel")}
        </Text>
        <Text className="text-foreground text-base">
          {t("experiments:joinCode.accessLevelValue")}
        </Text>
      </View>

      <View className="mt-4 gap-2">
        {isMember ? (
          <Button title={t("experiments:joinCode.openExperiment")} onPress={onOpen} />
        ) : (
          <>
            <Button
              title={isJoining ? t("experiments:joinCode.joining") : t("experiments:joinCode.join")}
              onPress={onJoin}
              isLoading={isJoining}
              isDisabled={isJoining || isOffline}
            />
            {isOffline ? (
              <Text className="text-muted-foreground text-center text-[12px]">
                {t("experiments:joinCode.offlineHint")}
              </Text>
            ) : null}
          </>
        )}
        {experiment.hasWorkbook ? null : (
          <Text className="text-muted-foreground text-center text-[12px] leading-5">
            {t("experiments:joinCode.noWorkbookHint")}
          </Text>
        )}
      </View>
    </View>
  );
}
