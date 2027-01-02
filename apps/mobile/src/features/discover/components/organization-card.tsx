import { Building2 } from "lucide-react-native";
import React from "react";
import { useTranslation } from "~/shared/i18n";
import { Avatar } from "~/shared/ui/Avatar";
import { RowItem } from "~/shared/ui/RowItem";
import { useThemeColors } from "~/shared/ui/hooks/use-theme-colors";
import { organizationTypeLabelKey } from "~/shared/ui/organization-type-label";
import { Text } from "~/shared/ui/text";

import type { OrganizationDirectoryEntry } from "@repo/api/domains/organization/organization.schema";

interface OrganizationCardProps {
  organization: OrganizationDirectoryEntry;
  isLast?: boolean;
  onPress: (id: string) => void;
}

export function OrganizationCard({ organization, isLast, onPress }: OrganizationCardProps) {
  const themeColors = useThemeColors();
  const { t } = useTranslation(["organizations", "common"]);

  const typeKey = organizationTypeLabelKey(organization.type);
  const meta = [
    typeKey ? t(typeKey) : null,
    organization.location,
    t("memberCount", { count: organization.memberCount }),
  ]
    .filter(Boolean)
    .join(" · ");

  const state =
    organization.membershipStatus === "member"
      ? { text: t("common:membership.member"), className: "text-primary font-semibold" }
      : organization.membershipStatus === "pending_request"
        ? {
            text: t("common:membership.requested"),
            className: "text-status-stale-foreground font-semibold",
          }
        : null;

  return (
    <RowItem
      icon={
        organization.logo ? (
          <Avatar uri={organization.logo} size={28} />
        ) : (
          <Building2 size={22} color={themeColors.primary} />
        )
      }
      title={organization.name}
      titleLines={2}
      isLast={isLast}
      subtitle={
        <>
          {organization.visibility === "private" ? `${t("common:membership.private")} · ` : null}
          {state ? (
            <>
              <Text className={state.className}>{state.text}</Text>
              {" · "}
            </>
          ) : null}
          {meta}
        </>
      }
      onPress={() => onPress(organization.id)}
    />
  );
}
