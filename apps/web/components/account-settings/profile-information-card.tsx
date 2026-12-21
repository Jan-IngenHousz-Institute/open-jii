"use client";

import { OrganizationRorChip } from "@/components/organizations/organization-ror-chip";
import { SettingsCard } from "@/components/shared/settings-card";
import { BriefcaseBusiness, Landmark, UserRound } from "lucide-react";

import type {
  CreateUserProfileBody,
  ProfileFields,
  SetAffiliationFromRorBody,
} from "@repo/api/domains/user/user.schema";
import {
  PROFILE_AFFILIATION_MAX_LENGTH,
  PROFILE_POSITION_MAX_LENGTH,
  zProfileAffiliation,
  zProfilePosition,
} from "@repo/api/domains/user/user.schema";
import { useTranslation } from "@repo/i18n";

import { InlineEditableProfileField } from "./inline-editable-profile-field";
import { ProfileAffiliationSuggestions } from "./profile-affiliation-suggestions";
import { ProfileCountryField } from "./profile-country-field";
import { ProfileLinksField } from "./profile-links-field";
import { ResearchInterestsField } from "./research-interests-field";

// The page always holds the name; only the request body may leave it out.
export type EditableProfile = CreateUserProfileBody &
  ProfileFields & { firstName: string; lastName: string; affiliationRor: string | null };

export type ProfileFieldsUpdate = Pick<
  CreateUserProfileBody,
  keyof ProfileFields | "expectedResearchInterests" | "expectedLinks"
>;

interface ProfileInformationCardProps {
  profile: EditableProfile;
  onSaveBio: (bio: string) => Promise<void>;
  onSaveFields: (fields: ProfileFieldsUpdate) => Promise<void>;
  onPickAffiliation: (pick: SetAffiliationFromRorBody) => Promise<void>;
  isPending?: boolean;
  /** A deactivated account sees its profile but cannot change it. */
  readOnly?: boolean;
}

export function ProfileInformationCard({
  profile,
  onSaveBio,
  onSaveFields,
  onPickAffiliation,
  isPending = false,
  readOnly = false,
}: ProfileInformationCardProps) {
  const { t } = useTranslation("account");

  return (
    <SettingsCard
      // Someone's own links: analytics captures no click in here, and replay masks the card.
      className="ph-no-capture"
      icon={UserRound}
      title={t("settings.ProfileInformationCard.title")}
      description={t("settings.ProfileInformationCard.description")}
      contentClassName="space-y-4"
    >
      {readOnly ? (
        <p className="text-muted-foreground text-sm" role="status">
          {t("settings.ProfileInformationCard.deactivatedNotice")}
        </p>
      ) : null}
      <div className="space-y-1">
        <InlineEditableProfileField
          icon={BriefcaseBusiness}
          label={t("settings.ProfileInformationCard.positionLabel")}
          value={profile.position}
          emptyValue={t("settings.ProfileInformationCard.positionEmpty")}
          schema={zProfilePosition}
          maxLength={PROFILE_POSITION_MAX_LENGTH}
          onSave={(position) => onSaveFields({ position })}
          isPending={isPending}
          readOnly={readOnly}
          emphasized
        />
        <InlineEditableProfileField
          icon={Landmark}
          label={t("settings.ProfileInformationCard.affiliationLabel")}
          value={profile.affiliation}
          emptyValue={t("settings.ProfileInformationCard.affiliationEmpty")}
          schema={zProfileAffiliation}
          maxLength={PROFILE_AFFILIATION_MAX_LENGTH}
          onSave={(affiliation) => onSaveFields({ affiliation })}
          isPending={isPending}
          readOnly={readOnly}
          adornment={
            profile.affiliationRor && profile.affiliation ? (
              <OrganizationRorChip
                rorId={profile.affiliationRor}
                organizationName={profile.affiliation}
              />
            ) : null
          }
          suggestions={(editor) => (
            <ProfileAffiliationSuggestions
              {...editor}
              stored={profile.affiliation}
              storedRor={profile.affiliationRor}
              onPick={onPickAffiliation}
            />
          )}
        />
        <ProfileCountryField
          value={profile.country}
          onSave={(country) => onSaveFields({ country })}
          isPending={isPending}
          readOnly={readOnly}
        />
      </div>
      <ResearchInterestsField
        interests={profile.researchInterests}
        onSave={(researchInterests, expectedResearchInterests) =>
          onSaveFields({ researchInterests, expectedResearchInterests })
        }
        isPending={isPending}
        readOnly={readOnly}
      />
      <ProfileLinksField
        links={profile.links}
        onSave={(links, expectedLinks) => onSaveFields({ links, expectedLinks })}
        isPending={isPending}
        readOnly={readOnly}
      />
      <InlineEditableProfileField
        label={t("settings.ProfileInformationCard.bio")}
        value={profile.bio ?? ""}
        emptyValue={t("settings.ProfileInformationCard.emptyBio")}
        placeholder={t("settings.ProfileInformationCard.bioPlaceholder")}
        onSave={onSaveBio}
        isPending={isPending}
        readOnly={readOnly}
        multiline
      />
    </SettingsCard>
  );
}
