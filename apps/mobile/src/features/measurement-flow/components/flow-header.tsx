import { X } from "lucide-react-native";
import React from "react";
import { Pressable, useWindowDimensions, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { StepBar } from "~/features/measurement-flow/components/step-bar";
import { useFlowStepInfo } from "~/features/measurement-flow/hooks/use-flow-step-info";
import { useMeasurementFlowStore } from "~/features/measurement-flow/stores/use-measurement-flow-store";
import { useTranslation } from "~/shared/i18n";
import { useThemeColors } from "~/shared/ui/hooks/use-theme-colors";
import { Text } from "~/shared/ui/text";

const HEADER_MAX_FONT_SCALE = 1.6;
/** From here on a second line of the name would cost the step too much height. */
const ONE_LINE_FONT_SCALE = 1.3;

interface FlowHeaderProps {
  title: string;
  onExitPress: () => void;
}

/** Where you are in the workbook, and the way out. */
export function FlowHeader({ title, onExitPress }: FlowHeaderProps) {
  const insets = useSafeAreaInsets();
  const { fontScale } = useWindowDimensions();
  const { foreground } = useThemeColors();
  const { t } = useTranslation("measurementFlow");
  const { currentStep, totalSteps, stepTypeKey } = useFlowStepInfo();
  const lastMatchedPath = useMeasurementFlowStore((s) => s.lastMatchedPath);

  return (
    <View className="px-[22px]" style={{ paddingTop: insets.top }}>
      <View className="flex-row items-center gap-3 py-1.5">
        <View className="min-w-0 flex-1">
          <Text
            className="text-muted-foreground text-[15px] font-medium tabular-nums"
            maxFontSizeMultiplier={HEADER_MAX_FONT_SCALE}
          >
            {`${t("hero.stepOfTotal", { step: currentStep, total: totalSteps })}, ${t(
              `hero.stepTypeLabel.${stepTypeKey}` as const,
            ).toLowerCase()}`}
          </Text>
          <Text
            numberOfLines={fontScale > ONE_LINE_FONT_SCALE ? 1 : 2}
            className="text-foreground text-[17px] font-semibold leading-[23px]"
            maxFontSizeMultiplier={HEADER_MAX_FONT_SCALE}
          >
            {title}
          </Text>
          {/* Which branch path the flow last routed through, so the
              researcher knows whether they're in e.g. the "remeasure" or
              "good" branch. The dot uses the path's authored color. */}
          {lastMatchedPath && (
            <View className="flex-row items-center gap-1.5 pt-0.5">
              <View
                className="h-2 w-2 rounded-full"
                style={{ backgroundColor: lastMatchedPath.color }}
              />
              <Text
                numberOfLines={1}
                className="text-foreground shrink text-[14px] font-medium"
                maxFontSizeMultiplier={HEADER_MAX_FONT_SCALE}
                accessibilityLabel={t("hero.branchPathA11y", { label: lastMatchedPath.label })}
              >
                {lastMatchedPath.label}
              </Text>
            </View>
          )}
        </View>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={t("hero.exitLabel")}
          onPress={onExitPress}
          className="-mr-3 h-[56px] w-[56px] items-center justify-center rounded-full active:opacity-60"
        >
          <X size={26} color={foreground} />
        </Pressable>
      </View>
      <StepBar step={currentStep} total={totalSteps} />
    </View>
  );
}
