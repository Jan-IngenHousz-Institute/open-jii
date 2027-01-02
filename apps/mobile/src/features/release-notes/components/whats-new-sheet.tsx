import { ExternalLink, FileText, WifiOff } from "lucide-react-native";
import React, { useCallback, useMemo } from "react";
import { Linking, Pressable, View } from "react-native";
import { useWhatsNew } from "~/features/release-notes/hooks/use-whats-new";
import { useWhatsNewSheetStore } from "~/features/release-notes/stores/use-whats-new-sheet-store";
import { useTranslation } from "~/shared/i18n";
import { useEnvVar } from "~/shared/stores/environment-store";
import { useIsOnline } from "~/shared/ui/hooks/use-is-online";
import { useThemeColors } from "~/shared/ui/hooks/use-theme-colors";
import { Sheet } from "~/shared/ui/sheet";
import { Text } from "~/shared/ui/text";
import { resolveExternalUrl } from "~/shared/utils/resolve-external-url";

import { WhatsNewFeed } from "./whats-new-feed";

const RELEASES_PATH = "/releases";

/** Shown when release notes can't be fetched because the device is offline (and none are cached). */
function WhatsNewOfflineState() {
  const { t } = useTranslation("whatsNew");
  const themeColors = useThemeColors();
  return (
    <View className="items-center gap-3 px-6 py-16">
      <View className="border-border h-16 w-16 items-center justify-center rounded-full border">
        <WifiOff size={28} color={themeColors.mutedForeground} />
      </View>
      <Text className="text-foreground text-center text-[16px] font-semibold">
        {t("offline.title")}
      </Text>
      <Text className="text-muted-foreground text-center text-sm leading-5">
        {t("offline.subtitle")}
      </Text>
    </View>
  );
}

/** Shown when there are no release notes available yet. */
function WhatsNewEmptyState() {
  const { t } = useTranslation("whatsNew");
  const themeColors = useThemeColors();
  return (
    <View className="items-center gap-3 px-6 py-16">
      <View className="border-border h-16 w-16 items-center justify-center rounded-full border">
        <FileText size={28} color={themeColors.mutedForeground} />
      </View>
      <Text className="text-foreground text-center text-[16px] font-semibold">{t("empty")}</Text>
      <Text className="text-muted-foreground text-center text-sm leading-5">
        {t("emptySubtitle")}
      </Text>
    </View>
  );
}

/** Content-sized What's new drawer; opened through its store. */
export function WhatsNewSheet() {
  const isOpen = useWhatsNewSheetStore((s) => s.isOpen);
  const close = useWhatsNewSheetStore((s) => s.close);
  const themeColors = useThemeColors();
  const { t } = useTranslation("whatsNew");
  const { entries, markSeen } = useWhatsNew();
  const hasEntries = entries.length > 0;
  // Offline is read from the shared connectivity hook, not useWhatsNew — the feed hook is untouched.
  // Undefined (first probe) is treated as online so we never flash the offline state on open.
  const { data: online } = useIsOnline();
  const isOffline = online === false;
  const webBaseUrl = useEnvVar("NEXT_AUTH_URI");
  const releaseNotesBaseUrl = useMemo(
    () => resolveExternalUrl(RELEASES_PATH, webBaseUrl),
    [webBaseUrl],
  );

  // Closing the panel stamps "seen" so the unread dot clears across devices.
  const handleClose = useCallback(() => {
    close();
    markSeen();
  }, [close, markSeen]);

  const footer = useMemo(
    () => (
      <Pressable
        onPress={() => void Linking.openURL(releaseNotesBaseUrl)}
        accessibilityRole="link"
        className="min-h-12 flex-row items-center gap-1.5 self-start active:opacity-60"
      >
        <Text className="text-primary text-sm font-semibold">{t("fullChangelog")}</Text>
        <ExternalLink size={14} color={themeColors.primary} />
      </Pressable>
    ),
    [releaseNotesBaseUrl, t, themeColors.primary],
  );

  return (
    <Sheet visible={isOpen} onClose={handleClose} title={t("title")} footer={footer}>
      {isOffline && !hasEntries ? (
        <WhatsNewOfflineState />
      ) : !hasEntries ? (
        <WhatsNewEmptyState />
      ) : (
        <WhatsNewFeed entries={entries} linkBaseHref={releaseNotesBaseUrl} />
      )}
    </Sheet>
  );
}
