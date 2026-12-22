import { BottomSheetFooter, BottomSheetModal, BottomSheetScrollView } from "@gorhom/bottom-sheet";
import type { BottomSheetFooterProps } from "@gorhom/bottom-sheet";
import { X } from "lucide-react-native";
import React, { useCallback, useState } from "react";
import { Keyboard, Pressable, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useTranslation } from "~/shared/i18n";
import { useBottomSheetController } from "~/shared/ui/hooks/use-bottom-sheet-controller";
import { useThemeColors } from "~/shared/ui/hooks/use-theme-colors";
import { Text } from "~/shared/ui/text";

const TOP_GAP = 4;
const FULL_HEIGHT = ["100%"];

export interface SheetProps {
  visible: boolean;
  /** Called once the sheet has closed: by swipe, backdrop, close button or Android back. */
  onClose: () => void;
  title: string;
  description?: string;
  /** Shown under the title. Memoize it: a new element remounts the header. */
  headerDetail?: React.ReactNode;
  /** Shown next to the close button. Memoize it as well. */
  headerAction?: React.ReactNode;
  /** `content` fits what is inside, `full` always takes the whole height. */
  size?: "content" | "full";
  /** Stays in place at the bottom while the content scrolls. */
  footer?: React.ReactNode;
  /** For sheets that open over a focused input. */
  dismissKeyboardOnPresent?: boolean;
  children: React.ReactNode;
}

/**
 * The one bottom sheet. It owns the handle, title, close button, backdrop,
 * keyboard, safe area and Android back; callers bring only their content.
 */
export function Sheet({
  visible,
  onClose,
  title,
  description,
  headerDetail,
  headerAction,
  size = "content",
  footer,
  dismissKeyboardOnPresent,
  children,
}: SheetProps) {
  const { sheetRef, renderBackdrop } = useBottomSheetController({
    visible,
    dismissKeyboardOnPresent,
  });
  const insets = useSafeAreaInsets();
  const { card, foreground, mutedForeground } = useThemeColors();
  const { t } = useTranslation("common");
  const closeLabel = t("close");
  // Dynamic sizing leaves the footer out, so the content makes room for it.
  const [footerHeight, setFooterHeight] = useState(0);

  // The header lives in the handle because dynamic sizing measures only the
  // handle and the scrollable's content.
  const renderHandle = useCallback(
    () => (
      <View className="px-4 pb-3">
        <View className="items-center pb-1 pt-2.5">
          <View
            style={{ width: 40, height: 4, borderRadius: 4, backgroundColor: mutedForeground }}
          />
        </View>
        <View className="flex-row items-start gap-2">
          <View className="min-w-0 flex-1 pt-2">
            <Text
              accessibilityRole="header"
              className="text-foreground text-[20px] font-semibold leading-[26px]"
            >
              {title}
            </Text>
            {description ? (
              <Text className="text-muted-foreground mt-1 text-[13px] leading-[19px]">
                {description}
              </Text>
            ) : null}
            {headerDetail}
          </View>
          {headerAction}
          <Pressable
            onPress={() => sheetRef.current?.dismiss()}
            accessibilityRole="button"
            accessibilityLabel={closeLabel}
            className="-mr-3 h-12 w-12 items-center justify-center active:opacity-60"
          >
            <X size={22} color={foreground} />
          </Pressable>
        </View>
      </View>
    ),
    [
      title,
      description,
      headerDetail,
      headerAction,
      closeLabel,
      foreground,
      mutedForeground,
      sheetRef,
    ],
  );

  const renderFooter = useCallback(
    (props: BottomSheetFooterProps) => (
      <BottomSheetFooter {...props}>
        <View
          className="border-border bg-card border-t px-4 pt-3"
          style={{ paddingBottom: insets.bottom + 12 }}
          onLayout={(event) => setFooterHeight(event.nativeEvent.layout.height)}
        >
          {footer}
        </View>
      </BottomSheetFooter>
    ),
    [footer, insets.bottom],
  );

  return (
    <BottomSheetModal
      ref={sheetRef}
      snapPoints={size === "full" ? FULL_HEIGHT : undefined}
      enableDynamicSizing={size === "content"}
      topInset={insets.top + TOP_GAP}
      backdropComponent={renderBackdrop}
      handleComponent={renderHandle}
      footerComponent={footer ? renderFooter : undefined}
      backgroundStyle={{ backgroundColor: card }}
      onDismiss={() => {
        Keyboard.dismiss();
        onClose();
      }}
      stackBehavior="push"
      keyboardBehavior="interactive"
      keyboardBlurBehavior="restore"
    >
      <BottomSheetScrollView
        keyboardShouldPersistTaps="handled"
        contentContainerStyle={{
          paddingHorizontal: 16,
          paddingBottom: (footer ? footerHeight : insets.bottom) + 16,
          gap: 12,
        }}
      >
        {children}
      </BottomSheetScrollView>
    </BottomSheetModal>
  );
}
