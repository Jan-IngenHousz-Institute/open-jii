"use client";

import { OrganizationAvatar } from "@/components/organizations/organization-avatar";
import { SettingsCard } from "@/components/shared/settings-card";
import { VisibilityBadge } from "@/components/visibility/visibility-badge";
import { useMyOrganizations } from "@/hooks/organization/useMyOrganizations/useMyOrganizations";
import { useSetOrganizationProfileDisplay } from "@/hooks/organization/useSetOrganizationProfileDisplay/useSetOrganizationProfileDisplay";
import { useLocale } from "@/hooks/useLocale";
import { AlertCircle, Building2, Loader2 } from "lucide-react";
import Link from "next/link";
import { useId } from "react";

import type { MyOrganization } from "@repo/api/domains/organization/organization.schema";
import { useTranslation } from "@repo/i18n";
import { Badge } from "@repo/ui/components/badge";
import { Switch } from "@repo/ui/components/switch";

interface MemberOfCardProps {
  /** A deactivated account sees its organizations but cannot change what its profile shows. */
  readOnly?: boolean;
}

export function MemberOfCard({ readOnly = false }: MemberOfCardProps) {
  const { t } = useTranslation("account");
  const locale = useLocale();
  const organizationsQuery = useMyOrganizations();

  const renderContent = () => {
    if (organizationsQuery.isPending) {
      return (
        <div className="text-muted-foreground flex items-center gap-2 text-sm" role="status">
          <Loader2 className="size-4 animate-spin" aria-hidden />
          {t("settings.MemberOfCard.loading")}
        </div>
      );
    }

    if (organizationsQuery.isError) {
      return (
        <div className="text-destructive flex items-start gap-2 text-sm" role="alert">
          <AlertCircle className="mt-0.5 size-4 shrink-0" aria-hidden />
          <span>{t("settings.MemberOfCard.loadFailed")}</span>
        </div>
      );
    }

    // A private organization stays listed while it is switched on, so it can be switched off.
    // A read-only account shows no choice as on, whatever the cached list still holds.
    const organizations = organizationsQuery.data
      .map((organization) => (readOnly ? { ...organization, showOnProfile: false } : organization))
      .filter(
        (organization) =>
          !organization.isPersonal &&
          (organization.visibility === "public" || organization.showOnProfile),
      )
      .sort((a, b) => a.name.localeCompare(b.name, locale));

    if (organizations.length === 0) {
      return (
        <p className="text-muted-foreground text-sm">
          {t("settings.MemberOfCard.empty")}{" "}
          <Link
            href={`/${locale}/platform/organizations`}
            className="text-primary underline underline-offset-2"
          >
            {t("settings.MemberOfCard.browse")}
          </Link>
        </p>
      );
    }

    return (
      <div className="space-y-4">
        <ul className="divide-y">
          {organizations.map((organization) => (
            <MemberOfRow
              key={organization.id}
              organization={organization}
              locale={locale}
              readOnly={readOnly}
            />
          ))}
        </ul>
        <p className="text-muted-foreground text-xs">{t("settings.MemberOfCard.help")}</p>
      </div>
    );
  };

  return (
    <SettingsCard
      icon={Building2}
      title={t("settings.MemberOfCard.title")}
      description={t("settings.MemberOfCard.description")}
    >
      {renderContent()}
    </SettingsCard>
  );
}

function MemberOfRow({
  organization,
  locale,
  readOnly,
}: {
  organization: MyOrganization;
  locale: string;
  readOnly: boolean;
}) {
  const { t } = useTranslation("account");
  const { t: tCommon } = useTranslation("common");
  const nameId = useId();
  const noteId = useId();
  const switchId = useId();
  const labelId = useId();
  const setDisplay = useSetOrganizationProfileDisplay();

  const roleLabels = {
    owner: tCommon("organizations.roles.owner"),
    admin: tCommon("organizations.roles.admin"),
    member: tCommon("organizations.roles.member"),
  };

  // While the save runs the switch shows what was asked; afterwards the refetched list decides.
  // A read-only account shows it off either way.
  const checked =
    !readOnly &&
    (setDisplay.isPending ? setDisplay.variables.showOnProfile : organization.showOnProfile);
  const isPrivate = organization.visibility === "private";

  return (
    <li className="flex flex-wrap items-center gap-x-4 gap-y-2 py-3 first:pt-0">
      <div className="flex min-w-48 flex-1 items-center gap-3">
        <OrganizationAvatar name={organization.name} />
        <div className="min-w-0 space-y-1">
          <Link
            id={nameId}
            href={`/${locale}/platform/organizations/${organization.id}`}
            className="break-words text-sm font-medium hover:underline"
          >
            {organization.name}
          </Link>
          {isPrivate ? (
            <p id={noteId} className="text-muted-foreground text-xs">
              {t("settings.MemberOfCard.privateNote")}
            </p>
          ) : null}
        </div>
      </div>
      <div className="flex shrink-0 items-center gap-3">
        <Badge variant="outline">{roleLabels[organization.role]}</Badge>
        <VisibilityBadge visibility={organization.visibility} privateOnly />
        <label id={labelId} htmlFor={switchId} className="text-muted-foreground text-sm">
          {t("settings.MemberOfCard.showOnProfile")}
        </label>
        <Switch
          id={switchId}
          aria-labelledby={`${labelId} ${nameId}`}
          aria-describedby={isPrivate ? noteId : undefined}
          checked={checked}
          disabled={readOnly || setDisplay.isPending}
          onCheckedChange={(showOnProfile) =>
            setDisplay.mutate({ id: organization.id, showOnProfile })
          }
        />
      </div>
    </li>
  );
}
