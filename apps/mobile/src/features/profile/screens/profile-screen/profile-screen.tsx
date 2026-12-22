import * as Application from "expo-application";
import { useScrollToTop } from "expo-router";
import * as Updates from "expo-updates";
import { FlaskConical } from "lucide-react-native";
import React, { useRef, useState } from "react";
import { ScrollView, View } from "react-native";
import type { ScrollViewInstance } from "react-native";
import { useSession } from "~/features/auth/hooks/use-session";
import { AppSettingsSheet } from "~/features/profile/components/app-settings-sheet";
import { DevSeedMeasurementsDialog } from "~/features/profile/components/dev-seed-measurements-dialog";
import { ProfileAccountCard } from "~/features/profile/components/profile-account-card";
import { ProfileHardwareCard } from "~/features/profile/components/profile-hardware-card";
import { ProfileIdentity } from "~/features/profile/components/profile-identity";
import { ProfileSignoutCard } from "~/features/profile/components/profile-signout-card";
import { useGetUserProfile } from "~/features/profile/hooks/use-get-user-profile";
import { useIsDevelopment } from "~/shared/device/use-is-development";
import { useTranslation } from "~/shared/i18n";
import { RowItem } from "~/shared/ui/RowItem";
import { useThemeColors } from "~/shared/ui/hooks/use-theme-colors";
import { SectionHeading } from "~/shared/ui/section-heading";
import { Text } from "~/shared/ui/text";

export function ProfileScreen() {
  const colors = useThemeColors();
  const { session } = useSession();
  const { userProfile } = useGetUserProfile(session?.data.user.id);
  const { t } = useTranslation("profile");
  const [settingsVisible, setSettingsVisible] = useState(false);
  // Dev tooling only appears when the app points at a non-prod environment.
  const isDev = useIsDevelopment();
  const scrollRef = useRef<ScrollViewInstance>(null);
  useScrollToTop(scrollRef);
  const [seedVisible, setSeedVisible] = useState(false);

  if (!session) return null;

  const { user } = session.data;
  const profileName = userProfile ? `${userProfile.firstName} ${userProfile.lastName}`.trim() : "";
  const displayName = profileName.length > 0 ? profileName : user.name;

  return (
    <ScrollView
      ref={scrollRef}
      className="bg-background flex-1"
      contentContainerStyle={{ paddingHorizontal: 22, paddingBottom: 32 }}
    >
      <ProfileIdentity name={displayName} email={user.email} imageUri={user.image} />
      <ProfileHardwareCard />
      <ProfileAccountCard onOpenAppSettings={() => setSettingsVisible(true)} />

      {isDev ? (
        <View className="mb-8">
          <SectionHeading title="Developer" />
          <RowItem
            icon={<FlaskConical size={22} color={colors.primary} />}
            title="Seed measurements"
            subtitle="Create fake pending rows to exercise the upload queue"
            onPress={() => setSeedVisible(true)}
            isLast
          />
        </View>
      ) : null}

      <ProfileSignoutCard />

      <Text className="text-muted-foreground mt-6 text-center text-[12px]">
        {t("footer", {
          version: Application.nativeApplicationVersion ?? "",
          build: Application.nativeBuildVersion ?? "",
        })}
      </Text>
      {Updates.updateId ? (
        <Text className="text-muted-foreground mt-1 text-center text-[11px]">
          {Updates.updateId}
        </Text>
      ) : null}

      <AppSettingsSheet visible={settingsVisible} onClose={() => setSettingsVisible(false)} />
      {isDev ? (
        <DevSeedMeasurementsDialog visible={seedVisible} onClose={() => setSeedVisible(false)} />
      ) : null}
    </ScrollView>
  );
}

export default ProfileScreen;
