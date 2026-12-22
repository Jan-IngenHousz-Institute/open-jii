import { router } from "expo-router";
import { Compass } from "lucide-react-native";
import React from "react";
import { useExperimentOnboardingState } from "~/features/experiments/hooks/use-experiment-onboarding-state";
import { useOrganizationOnboardingState } from "~/features/organizations/hooks/use-organization-onboarding-state";
import { JoinCard } from "~/shared/composition/join-card";
import { useTranslation } from "~/shared/i18n";
import { RowItem } from "~/shared/ui/RowItem";
import { useThemeColors } from "~/shared/ui/hooks/use-theme-colors";

export function HomeDiscoverCard() {
  const { state } = useExperimentOnboardingState();
  return state?.kind === "none" ? <JoinOptions /> : null;
}

function JoinOptions() {
  const { t } = useTranslation("home");
  const colors = useThemeColors();
  const { state, isLoading } = useOrganizationOnboardingState();
  if (!state || isLoading) return null;

  return (
    <>
      {state.kind === "pending" && (
        <RowItem
          icon={<Compass size={22} color={colors.primary} />}
          title={t("organizations.pendingTitle")}
          subtitle={state.organization.name}
          onPress={() =>
            router.push({
              pathname: "/organizations/[id]",
              params: { id: state.organization.id },
            })
          }
          isLast
        />
      )}
      <JoinCard />
    </>
  );
}
