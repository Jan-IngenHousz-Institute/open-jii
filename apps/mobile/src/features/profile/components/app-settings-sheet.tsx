import { Check, Moon, Sun } from "lucide-react-native";
import React from "react";
import { Pressable, View } from "react-native";
import type { SupportedLocale } from "~/shared/i18n";
import { setLanguage, useTranslation } from "~/shared/i18n";
import { cn } from "~/shared/ui/cn";
import type { ThemePreference } from "~/shared/ui/context/ThemeContext";
import { useThemeColors } from "~/shared/ui/hooks/use-theme-colors";
import { useThemePreference } from "~/shared/ui/hooks/use-theme-preference";
import { SectionHeading } from "~/shared/ui/section-heading";
import { Sheet } from "~/shared/ui/sheet";
import { Text } from "~/shared/ui/text";

const THEME_OPTIONS: {
  key: ThemePreference;
  labelKey: "themeLight" | "themeDark";
  Icon: typeof Sun;
}[] = [
  { key: "light", labelKey: "themeLight", Icon: Sun },
  { key: "dark", labelKey: "themeDark", Icon: Moon },
];

// Language names are shown as autonyms (each in its own language), so they are
// intentionally not translated.
const LANGUAGE_OPTIONS: { key: SupportedLocale; name: string }[] = [
  { key: "en-US", name: "English" },
  { key: "nl-NL", name: "Nederlands" },
];

interface OptionRowProps {
  label: string;
  note?: string;
  icon?: React.ReactNode;
  isActive: boolean;
  isLast: boolean;
  onPress: () => void;
}

function OptionRow({ label, note, icon, isActive, isLast, onPress }: OptionRowProps) {
  const { primary } = useThemeColors();
  return (
    <Pressable
      accessibilityRole="radio"
      accessibilityState={{ checked: isActive }}
      onPress={onPress}
      className={cn(
        "min-h-14 flex-row items-center gap-3 py-3 active:opacity-60",
        !isLast && "border-border border-b",
      )}
    >
      {icon}
      <View className="min-w-0 flex-1">
        <Text
          className={cn("text-[16px] font-medium", isActive ? "text-primary" : "text-foreground")}
        >
          {label}
        </Text>
        {note ? <Text className="text-muted-foreground mt-0.5 text-[13px]">{note}</Text> : null}
      </View>
      {isActive ? <Check size={22} color={primary} /> : null}
    </Pressable>
  );
}

interface AppSettingsSheetProps {
  visible: boolean;
  onClose: () => void;
}

export function AppSettingsSheet({ visible, onClose }: AppSettingsSheetProps) {
  const themeColors = useThemeColors();
  const { t, i18n } = useTranslation("profile");
  const { themePreference, changeTheme } = useThemePreference();

  return (
    <Sheet visible={visible} onClose={onClose} title={t("appSettingsSheet.title")}>
      <View>
        <SectionHeading title={t("appSettingsSheet.themeLabel")} />
        {THEME_OPTIONS.map(({ key, labelKey, Icon }, index) => {
          const isActive = themePreference === key;
          return (
            <OptionRow
              key={key}
              label={t(labelKey)}
              icon={
                <Icon size={22} color={isActive ? themeColors.primary : themeColors.foreground} />
              }
              isActive={isActive}
              isLast={index === THEME_OPTIONS.length - 1}
              onPress={() => void changeTheme(key)}
            />
          );
        })}
      </View>

      <View className="mt-3">
        <SectionHeading title={t("appSettingsSheet.languageLabel")} />
        {LANGUAGE_OPTIONS.map(({ key, name }, index) => (
          <OptionRow
            key={key}
            label={name}
            note={key === "nl-NL" ? t("appSettingsSheet.dutchTranslationNote") : undefined}
            isActive={i18n.language === key}
            isLast={index === LANGUAGE_OPTIONS.length - 1}
            onPress={() => void setLanguage(key)}
          />
        ))}
      </View>
    </Sheet>
  );
}
