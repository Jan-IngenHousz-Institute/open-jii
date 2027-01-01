import React from "react";
import { Controller, useForm } from "react-hook-form";
import { View } from "react-native";
import type { OperatorRequest } from "~/features/calibration/hooks/use-calibration-operator";
import { useTranslation } from "~/shared/i18n";
import { Button } from "~/shared/ui/Button";
import { Card } from "~/shared/ui/Card";
import { Input } from "~/shared/ui/Input";
import { Text } from "~/shared/ui/text";

import { CalibrationNextReads } from "./calibration-next-reads";

interface CalibrationAcknowledgePromptProps {
  request: Extract<OperatorRequest, { kind: "acknowledge" }>;
}

/** A step the operator does by hand; a gated one goes on only once its token is typed. */
export function CalibrationAcknowledgePrompt({ request }: CalibrationAcknowledgePromptProps) {
  const { t } = useTranslation("calibration");
  const { control, watch } = useForm<{ token: string }>({ defaultValues: { token: "" } });
  const confirm = request.confirm;
  const isGated = confirm !== undefined;
  const isTokenTyped = !isGated || watch("token").trim() === confirm;

  function accept() {
    request.resolve(true);
  }

  function decline() {
    request.resolve(false);
  }

  return (
    <Card className="gap-3">
      <Text className="text-foreground text-[15px]">{request.prompt}</Text>
      {isGated ? (
        <Controller
          control={control}
          name="token"
          render={({ field }) => (
            <Input
              label={t("prompt.confirmLabel", { token: confirm })}
              value={field.value}
              onChangeText={field.onChange}
              autoCapitalize="none"
              autoCorrect={false}
            />
          )}
        />
      ) : null}
      <CalibrationNextReads next={request.next} />
      <View className="gap-2">
        <Button
          title={t("prompt.continue")}
          variant="primary"
          onPress={accept}
          isDisabled={!isTokenTyped}
        />
        <Button title={t("prompt.decline")} variant="ghost" onPress={decline} />
      </View>
    </Card>
  );
}
