import { router } from "expo-router";
import React from "react";
import { Text, View } from "react-native";
import { useTranslation } from "~/shared/i18n";
import { Button } from "~/shared/ui/Button";

export function ExperimentUnavailable() {
  const { t } = useTranslation(["common", "experiments"]);

  return (
    <View className="items-center px-8 py-16">
      <Text className="text-center font-poppins-bold text-[17px] text-on-surface">
        {t("experiments:detail.unavailable")}
      </Text>
      <Text className="mt-2 text-center text-[13px] text-muted-body">
        {t("experiments:detail.unavailableHint")}
      </Text>
      <View className="mt-6">
        <Button title={t("common:back")} onPress={() => router.back()} variant="light" />
      </View>
    </View>
  );
}
