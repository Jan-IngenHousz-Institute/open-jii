"use client";

import { useState } from "react";
import { useCreateUserProfile } from "~/hooks/profile/useCreateUserProfile/useCreateUserProfile";
import { useGetUserProfile } from "~/hooks/profile/useGetUserProfile/useGetUserProfile";
import { parseApiError } from "~/util/apiError";

import type { CreateUserProfileBody } from "@repo/api/domains/user/user.schema";
import { zProfileCountry } from "@repo/api/domains/user/user.schema";
import type { User } from "@repo/auth/types";
import { useTranslation } from "@repo/i18n";
import { toast } from "@repo/ui/hooks/use-toast";

import { ErrorDisplay } from "../error-display";
import { AccountIdentityCard } from "./account-identity-card";
import { DangerZoneCard } from "./danger-zone/danger-zone-card";
import { MemberOfCard } from "./member-of-card";
import { NewsletterSubscriptionCard } from "./newsletter-subscription-card";
import { OrcidIdCard } from "./orcid-id-card";
import { ProfileInformationCard } from "./profile-information-card";
import type { EditableProfile, ProfileFieldsUpdate } from "./profile-information-card";

export function AccountSettings({ user }: { user: User | null }) {
  const { t } = useTranslation("account");

  const {
    data: userProfile,
    isLoading: isLoadingProfile,
    error,
  } = useGetUserProfile(user?.id ?? "");

  if (isLoadingProfile) {
    return <div>{t("settings.loading")}</div>;
  }

  if (error) {
    return <ErrorDisplay error={error} title={t("settings.errorTitle")} />;
  }

  const initialValues: EditableProfile = userProfile
    ? {
        firstName: userProfile.firstName,
        lastName: userProfile.lastName,
        bio: userProfile.bio ?? "",
        activated: userProfile.activated ?? true,
        avatarUrl: userProfile.avatarUrl ?? user?.image ?? null,
        position: userProfile.position,
        affiliation: userProfile.affiliation,
        // A stored code outside the current list reads as no country.
        country: zProfileCountry.safeParse(userProfile.country).data ?? null,
        links: userProfile.links,
        researchInterests: userProfile.researchInterests,
      }
    : {
        firstName: "",
        lastName: "",
        bio: "",
        activated: true,
        avatarUrl: user?.image ?? null,
        position: null,
        affiliation: null,
        country: null,
        links: [],
        researchInterests: [],
      };

  return (
    <AccountSettingsContent
      initialValues={initialValues}
      userId={user?.id ?? ""}
      email={user?.email ?? null}
      orcidId={userProfile?.orcidId ?? null}
    />
  );
}

function AccountSettingsContent({
  initialValues,
  userId,
  email,
  orcidId,
}: {
  initialValues: EditableProfile;
  userId: string;
  email?: string | null;
  orcidId: string | null;
}) {
  const { t } = useTranslation("account");
  const [profile, setProfile] = useState(initialValues);
  const { mutateAsync: updateProfile, isPending } = useCreateUserProfile({
    onSuccess: () => {
      toast({ description: t("settings.saved") });
    },
  });

  // Each save sends only what changed, so a stale tab cannot overwrite what another save stored.
  const saveProfile = (body: CreateUserProfileBody) =>
    updateProfile(body, {
      onSuccess: () => setProfile((current) => ({ ...current, ...body })),
      onError: (error) =>
        toast({
          // A failure with no API error body, such as a dropped connection, has no message.
          description: parseApiError(error)?.message ?? t("settings.saveFailed"),
          variant: "destructive",
        }),
    });

  const saveName = async (displayName: string) => {
    const parts = displayName.trim().split(/\s+/).filter(Boolean);
    const firstName = parts[0] ?? "";
    const lastName = parts.slice(1).join(" ") || profile.lastName;

    if (firstName.length < 2 || lastName.length < 2) {
      toast({
        description: t("settings.ProfileInformationCard.nameValidation"),
        variant: "destructive",
      });
      return;
    }

    await saveProfile({ firstName, lastName });
  };

  const saveAvatarUrl = async (avatarUrl: string) => {
    const trimmedUrl = avatarUrl.trim();
    await saveProfile({ avatarUrl: trimmedUrl || null });
  };

  const saveBio = async (bio: string) => {
    await saveProfile({ bio });
  };

  const readOnly = profile.activated === false;

  const saveFields = async (fields: ProfileFieldsUpdate) => {
    await saveProfile(fields);
  };

  return (
    <div className="mx-auto w-full max-w-5xl space-y-6">
      <AccountIdentityCard
        profile={profile}
        email={email}
        onSaveName={saveName}
        onSaveAvatarUrl={saveAvatarUrl}
        isPending={isPending}
        readOnly={readOnly}
      />
      <ProfileInformationCard
        profile={profile}
        onSaveBio={saveBio}
        onSaveFields={saveFields}
        isPending={isPending}
        readOnly={readOnly}
      />
      <MemberOfCard readOnly={readOnly} />
      <OrcidIdCard orcidId={orcidId} />
      <NewsletterSubscriptionCard />
      <DangerZoneCard profile={profile} userId={userId} />
    </div>
  );
}
