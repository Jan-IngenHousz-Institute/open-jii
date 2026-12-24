import React, { useState } from "react";
import { View } from "react-native";
import {
  JOIN_MESSAGE_MAX_LENGTH,
  normalizeJoinMessage,
} from "~/features/organizations/domain/join-message";
import { useRequestJoinOrganization } from "~/features/organizations/hooks/use-request-join-organization";
import { useTranslation } from "~/shared/i18n";
import { Button } from "~/shared/ui/Button";
import { Input } from "~/shared/ui/Input";
import { useIsOnline } from "~/shared/ui/hooks/use-is-online";
import { Sheet } from "~/shared/ui/sheet";
import { Text } from "~/shared/ui/text";

interface JoinRequestSheetProps {
  visible: boolean;
  onClose: () => void;
  organizationId: string;
  organizationName: string;
}

export function JoinRequestSheet({
  visible,
  onClose,
  organizationId,
  organizationName,
}: JoinRequestSheetProps) {
  const { t } = useTranslation(["common", "organizations"]);
  const [message, setMessage] = useState("");
  const { requestJoin, isPending } = useRequestJoinOrganization(organizationName);
  // Connectivity can drop after the CTA opened this sheet; an offlineFirst
  // mutation submitted then pauses and fires by itself on reconnect.
  const { data: online } = useIsOnline();
  const isOffline = online === false;

  const send = () => {
    if (isOffline || isPending) return;
    requestJoin(
      { id: organizationId, message: normalizeJoinMessage(message) },
      // No onError: the hook owns the toast, and a failure must leave the
      // sheet open with the message intact so the user can retry.
      {
        onSuccess: () => {
          setMessage("");
          onClose();
        },
      },
    );
  };

  return (
    <Sheet
      visible={visible}
      onClose={onClose}
      title={t("organizations:join.sheetTitle", { name: organizationName })}
      description={t("organizations:join.sheetHint")}
    >
      <View>
        <Input
          asBottomSheet
          value={message}
          onChangeText={setMessage}
          placeholder={t("organizations:join.messagePlaceholder")}
          accessibilityLabel={t("organizations:join.sheetHint")}
          multiline
          numberOfLines={4}
          maxLength={JOIN_MESSAGE_MAX_LENGTH}
          editable={!isPending}
          textAlignVertical="top"
          containerStyle={{ marginBottom: 0 }}
          style={{ minHeight: 88 }}
        />
        <Text className="text-muted-foreground mt-1 text-right text-[11px]">
          {t("organizations:join.messageCounter", {
            n: message.length,
            max: JOIN_MESSAGE_MAX_LENGTH,
          })}
        </Text>
      </View>

      <Button
        title={isPending ? t("organizations:join.sending") : t("organizations:join.send")}
        onPress={send}
        isLoading={isPending}
        isDisabled={isPending || isOffline}
      />
      {isOffline ? (
        <Text className="text-muted-foreground text-center text-[12px]">
          {t("organizations:join.offlineHint")}
        </Text>
      ) : null}
      <Button
        title={t("common:cancel")}
        onPress={onClose}
        variant="secondary"
        isDisabled={isPending}
      />
    </Sheet>
  );
}
