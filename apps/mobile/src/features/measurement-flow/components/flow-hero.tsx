import { LinearGradient } from "expo-linear-gradient";
import { X } from "lucide-react-native";
import React, { useEffect } from "react";
import { Pressable, View } from "react-native";
import Animated, {
  Easing,
  useAnimatedStyle,
  useSharedValue,
  withTiming,
} from "react-native-reanimated";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useFlowStepInfo } from "~/features/measurement-flow/hooks/use-flow-step-info";
import { useQuestionLayout } from "~/features/measurement-flow/hooks/use-question-layout";
import { useMeasurementFlowStore } from "~/features/measurement-flow/stores/use-measurement-flow-store";
import { useTranslation } from "~/shared/i18n";
import { themeFonts } from "~/shared/theme/tokens.generated";
import { useThemeColors } from "~/shared/ui/hooks/use-theme-colors";
import { Text } from "~/shared/ui/text";

interface FlowHeroProps {
  title: string;
  onExitPress: () => void;
}

/**
 * Hero chrome that sits on top of the screen-level photo backdrop.
 * Background gradients + eyebrow + X + progress strip live here; the
 * photo itself is owned by MeasurementFlowScreen so it can extend behind
 * the rounded card body.
 */
export function FlowHero({ title, onExitPress }: FlowHeroProps) {
  const colors = useThemeColors();
  const insets = useSafeAreaInsets();
  const { t } = useTranslation("measurementFlow");
  const { currentStep, totalSteps, stepTypeKey, progress } = useFlowStepInfo();
  const { compact: shortWindow, typing } = useQuestionLayout();
  const compact = shortWindow && stepTypeKey === "question";
  const lastMatchedPath = useMeasurementFlowStore((s) => s.lastMatchedPath);

  const step = t("hero.stepOfTotal", { step: currentStep, total: totalSteps });
  const stepType = t(`hero.stepTypeLabel.${stepTypeKey}` as const);
  const progressValue = useSharedValue(progress);
  useEffect(() => {
    progressValue.value = withTiming(progress, {
      duration: 320,
      easing: Easing.out(Easing.cubic),
    });
  }, [progress, progressValue]);

  const progressStyle = useAnimatedStyle(() => ({
    width: `${progressValue.value * 100}%`,
  }));

  if (compact && typing) return <View style={{ height: insets.top }} />;

  return (
    <View style={{ paddingTop: insets.top, position: "relative" }}>
      {/* Soft top-center highlight in the brand accent.
          The dark mask is owned by MeasurementFlowScreen so it can
          extend the full photo area, not just this hero box. */}
      <LinearGradient
        colors={[colors.brandAccent + "2E", colors.brandAccent + "00"]}
        start={{ x: 0.5, y: 0 }}
        end={{ x: 0.5, y: 0.65 }}
        className="absolute inset-0"
        style={{ pointerEvents: "none" }}
      />

      <View className={compact ? "px-5 pb-2 pt-1" : "px-5 pb-5 pt-3"}>
        <View className="flex-row items-start justify-between">
          <View className="flex-1 pr-3">
            {!compact && (
              <Text
                className="text-brand-chrome-foreground/70 text-[11px] font-bold"
                style={{ letterSpacing: 1.6 }}
              >
                {t("hero.activeFlow")}
              </Text>
            )}
            <Text
              numberOfLines={compact ? 1 : 2}
              className="text-brand-chrome-foreground mt-1"
              style={{ fontFamily: themeFonts.bold, fontSize: 22, lineHeight: 26 }}
            >
              {title}
            </Text>
            {/* Which branch path the flow last routed through, so the
                researcher knows whether they're in e.g. the "remeasure" or
                "good" branch. The dot uses the path's authored color. */}
            {lastMatchedPath && (
              <View className="mt-2 flex-row">
                <View className="bg-brand-chrome-foreground/15 flex-row items-center gap-1.5 rounded-full px-2.5 py-1">
                  <View
                    className="h-2 w-2 rounded-full"
                    style={{ backgroundColor: lastMatchedPath.color }}
                  />
                  <Text
                    numberOfLines={1}
                    className="text-brand-chrome-foreground text-[11px] font-semibold"
                    accessibilityLabel={t("hero.branchPathA11y", { label: lastMatchedPath.label })}
                  >
                    {lastMatchedPath.label}
                  </Text>
                </View>
              </View>
            )}
          </View>
          {compact && (
            <Text className="text-brand-chrome-foreground/80 mr-3 self-center text-[12px]">
              {step} · {stepType}
            </Text>
          )}
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={t("hero.exitLabel")}
            onPress={onExitPress}
            hitSlop={8}
            className="bg-brand-chrome-foreground/15 h-10 w-10 items-center justify-center rounded-full"
          >
            <X size={22} color={colors.brandChromeForeground} />
          </Pressable>
        </View>

        <View className={compact ? "" : "mt-5"}>
          {!compact && (
            <View className="flex-row items-center justify-between">
              <Text className="text-brand-chrome-foreground/80 text-[12px]">{step}</Text>
              <Text className="text-brand-chrome-foreground/80 text-[12px]">{stepType}</Text>
            </View>
          )}
          <View className="bg-brand-chrome-foreground/15 mt-2 h-1.5 overflow-hidden rounded-full">
            <Animated.View
              style={[{ height: "100%", backgroundColor: colors.brandAccent }, progressStyle]}
            />
          </View>
        </View>
      </View>
    </View>
  );
}
