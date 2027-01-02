"use client";

import { useLocale } from "@/hooks/useLocale";
import { ORPCError } from "@orpc/client";
import { redirect } from "next/navigation";
import { useCreateUserProfile } from "~/hooks/profile/useCreateUserProfile/useCreateUserProfile";
import { useGetUserProfile } from "~/hooks/profile/useGetUserProfile/useGetUserProfile";
import { useSetAffiliationFromRor } from "~/hooks/profile/useSetAffiliationFromRor/useSetAffiliationFromRor";
import { parseApiError } from "~/util/apiError";

import type {
  CreateUserProfileBody,
  SetAffiliationFromRorBody,
} from "@repo/api/domains/user/user.schema";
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
import type { SavedProfile } from "./orcid-import/orcid-import-rows";
import { ProfileInformationCard } from "./profile-information-card";
import type { EditableProfile, ProfileFieldsUpdate } from "./profile-information-card";

export function AccountSettings({ user }: { user: User | null }) {
  const { t } = useTranslation("account");
  const locale = useLocale();

  const {
    data: userProfile,
    isLoading: isLoadingProfile,
    error,
  } = useGetUserProfile(user?.id ?? "");

  if (isLoadingProfile) {
    return <div>{t("settings.loading")}</div>;
  }

  if (error) {
    if (
      user?.registered &&
      !userProfile &&
      error instanceof ORPCError &&
      error.code === "NOT_FOUND"
    ) {
      return redirect(`/${locale}/register`);
    }
    return <ErrorDisplay error={error} title={t("settings.errorTitle")} />;
  }

  const profile: EditableProfile = userProfile
    ? {
        firstName: userProfile.firstName,
        lastName: userProfile.lastName,
        bio: userProfile.bio ?? "",
        activated: userProfile.activated ?? true,
        avatarUrl: userProfile.avatarUrl ?? null,
        position: userProfile.position,
        affiliation: userProfile.affiliation,
        affiliationRor: userProfile.affiliationRor,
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
        avatarUrl: null,
        position: null,
        affiliation: null,
        affiliationRor: null,
        country: null,
        links: [],
        researchInterests: [],
      };

  return (
    <AccountSettingsContent
      profile={profile}
      userId={user?.id ?? ""}
      email={user?.email ?? null}
      orcidId={userProfile?.orcidId ?? null}
      orcidImportedAt={userProfile?.orcidImportedAt ?? null}
      savedProfile={userProfile}
    />
  );
}

// The cards always show the profile query as it now stands; only an open editor keeps a draft.
function AccountSettingsContent({
  profile,
  userId,
  email,
  orcidId,
  orcidImportedAt,
  savedProfile,
}: {
  profile: EditableProfile;
  userId: string;
  email?: string | null;
  orcidId: string | null;
  orcidImportedAt: string | null;
  /** The profile as the server holds it, which an ORCID import compares against. */
  savedProfile: SavedProfile | undefined;
}) {
  const { t } = useTranslation("account");
  const { mutateAsync: updateProfile, isPending } = useCreateUserProfile({
    onSuccess: () => {
      toast({ description: t("settings.saved") });
    },
  });
  // Its own toasts; the pick shares the save's pending state, so no other editor saves and no
  // ORCID import starts meanwhile.
  const { mutateAsync: setAffiliationFromRor, isPending: isPicking } = useSetAffiliationFromRor();
  const isSaving = isPending || isPicking;

  // Each save sends only the fields it changed, so it leaves the others as another save stored
  // them. Interests and links go as whole lists with the list the edit started from, and the
  // server refuses one whose list has changed since.
  const saveProfile = (body: CreateUserProfileBody) =>
    updateProfile(body, {
      onError: (error) => {
        const parsed = parseApiError(error);
        toast({
          // A list changed elsewhere since the edit started; the refetch shows the stored one.
          // A failure with no API error body, such as a dropped connection, has no message.
          description:
            parsed?.code === "CONFLICT"
              ? t("settings.saveConflict")
              : (parsed?.message ?? t("settings.saveFailed")),
          variant: "destructive",
        });
      },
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

  const pickAffiliation = async (pick: SetAffiliationFromRorBody) => {
    await setAffiliationFromRor(pick);
  };

  return (
    <div className="mx-auto w-full max-w-5xl space-y-6">
      {/* Turning read-only remounts the cards that hold editors, so none stays open with a draft. */}
      <AccountIdentityCard
        key={`identity-${readOnly}`}
        profile={profile}
        email={email}
        onSaveName={saveName}
        onSaveAvatarUrl={saveAvatarUrl}
        isPending={isSaving}
        readOnly={readOnly}
      />
      <ProfileInformationCard
        key={`information-${readOnly}`}
        profile={profile}
        onSaveBio={saveBio}
        onSaveFields={saveFields}
        onPickAffiliation={pickAffiliation}
        isPending={isSaving}
        readOnly={readOnly}
      />
      <MemberOfCard readOnly={readOnly} />
      <OrcidIdCard
        orcidId={orcidId}
        orcidImportedAt={orcidImportedAt}
        profile={savedProfile}
        isPending={isSaving}
      />
      <NewsletterSubscriptionCard />
      <DangerZoneCard profile={profile} userId={userId} />
    </div>
  );
}
