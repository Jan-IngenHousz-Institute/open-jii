import { ChevronUp } from "lucide-react-native";
import React, { useCallback, useRef, useState } from "react";
import {
  NativeScrollEvent,
  NativeSyntheticEvent,
  Pressable,
  ScrollViewInstance,
  View,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useTranslation } from "~/shared/i18n";
import { Button } from "~/shared/ui/Button";
import { useThemeColors } from "~/shared/ui/hooks/use-theme-colors";

const SCROLL_THRESHOLD = 100;

export function useScrollToTop() {
  const scrollViewRef = useRef<ScrollViewInstance>(null);
  const [hasScrolled, setHasScrolled] = useState(false);

  const handleScroll = useCallback((event: NativeSyntheticEvent<NativeScrollEvent>) => {
    setHasScrolled(event.nativeEvent.contentOffset.y > SCROLL_THRESHOLD);
  }, []);

  const scrollToTop = useCallback(() => {
    scrollViewRef.current?.scrollTo({ y: 0, animated: true });
  }, []);

  return { scrollViewRef, hasScrolled, handleScroll, scrollToTop };
}

interface AnalysisActionBarProps {
  hasScrolled: boolean;
  isUploading: boolean;
  canAccept: boolean;
  onScrollToTop: () => void;
  onRetry: () => void;
  onUpload: () => void;
}

export function AnalysisActionBar({
  hasScrolled,
  isUploading,
  canAccept,
  onScrollToTop,
  onRetry,
  onUpload,
}: AnalysisActionBarProps) {
  const colors = useThemeColors();
  const { t } = useTranslation("measurementFlow");
  const insets = useSafeAreaInsets();

  return (
    <View className="gap-1 px-[22px] pt-2" style={{ paddingBottom: insets.bottom + 12 }}>
      {hasScrolled && (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={t("measurementFlow:analysis.actionBar.scrollToTop")}
          onPress={onScrollToTop}
          className="bg-secondary absolute -top-16 right-[22px] h-12 w-12 items-center justify-center rounded-full active:opacity-70"
        >
          <ChevronUp size={22} color={colors.secondaryForeground} />
        </Pressable>
      )}
      <Button
        title={
          isUploading
            ? t("measurementFlow:analysis.actionBar.uploading")
            : t("measurementFlow:analysis.actionBar.acceptData")
        }
        onPress={onUpload}
        isDisabled={isUploading || !canAccept}
        size="lg"
      />
      <Button
        title={t("measurementFlow:analysis.actionBar.discardRetry")}
        onPress={onRetry}
        isDisabled={isUploading}
        variant="quiet"
      />
    </View>
  );
}
