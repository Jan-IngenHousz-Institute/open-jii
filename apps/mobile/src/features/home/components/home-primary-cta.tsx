import { useRouter } from "expo-router";
import { ChevronRight, Leaf } from "lucide-react-native";
import React from "react";
import { Pressable, View } from "react-native";
import { useTranslation } from "~/shared/i18n";
import { Button } from "~/shared/ui/Button";
import { useThemeColors } from "~/shared/ui/hooks/use-theme-colors";
import { Text } from "~/shared/ui/text";

export function HomePrimaryCta() {
  const router = useRouter();
  const { t } = useTranslation("home");
  const colors = useThemeColors();

  const onStart = () => router.push("/measurement-flow");

  return (
    <Pressable onPress={onStart} className="mt-2">
      <View className="bg-brand-accent border-brand-chrome/10 overflow-hidden rounded-xl border p-[18px]">
        <View
          className="absolute -right-[10px] -top-[10px] opacity-25"
          style={{ pointerEvents: "none" }}
        >
          <Leaf size={120} color={colors.brandChrome} strokeWidth={1.2} />
        </View>

        <View className="relative">
          <Text className="text-brand-chrome text-[19px] font-bold">{t("cta.title")}</Text>
          <Text className="text-brand-chrome/80 mb-[14px] mt-[4px] max-w-[240px] text-[13px]">
            {t("cta.body")}
          </Text>
          <Button
            title={t("cta.action")}
            onPress={onStart}
            variant="primary"
            size="md"
            style={{ alignSelf: "flex-start" }}
            icon={<ChevronRight size={18} color={colors.primaryForeground} />}
            iconPosition="right"
          />
        </View>
      </View>
    </Pressable>
  );
}
