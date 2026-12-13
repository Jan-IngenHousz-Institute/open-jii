"use client";

import { IntentLink } from "@/components/navigation/intent-link/intent-link";

import type { ExperimentContributor } from "@repo/api/domains/experiment/contributors/experiment-contributors.schema";
import { useTranslation } from "@repo/i18n";

import { ownName } from "../people/person-name";
import { UserAvatar } from "../user-avatar";

interface ExperimentMembersTrailProps {
  /**
   * The faces to show — grant holders only, pseudonymised where the experiment says
   * so. Deliberately a narrower set than {@link collaboratorCount}, since naming who
   * holds access needs `can(share)` and a headcount does not.
   */
  contributors: ExperimentContributor[];
  /** Every row the collaborators surface would list; the number this trail states. */
  collaboratorCount: number;
  href: string;
  isLoading?: boolean;
  /** The read failed, so the count is unknown rather than zero. */
  isError?: boolean;
}

const MAX_VISIBLE_AVATARS = 5;

/**
 * An avatar sample plus an authoritative total, which do not have to agree: an
 * organization-owned experiment has collaborators whose access is their org role, and
 * they have no face to show here. So the total drives the label and the remainder,
 * and the faces are whatever may be credited.
 */
export function ExperimentMembersTrail({
  contributors,
  collaboratorCount,
  href,
  isLoading = false,
  isError = false,
}: ExperimentMembersTrailProps) {
  const { t } = useTranslation();

  if (isLoading) {
    return (
      <div className="flex items-center gap-2">
        <div className="flex -space-x-2">
          {Array.from({ length: 3 }).map((_, i) => (
            <div
              key={i}
              className="h-6 w-6 animate-pulse rounded-full bg-muted ring-2 ring-background"
            />
          ))}
        </div>
      </div>
    );
  }

  // Checked before the zero: a failed read has no count, and rendering "none yet"
  // would state as fact something the server never answered.
  if (isError) {
    return <p className="text-sm text-destructive">{t("sharing.loadFailed")}</p>;
  }

  // The count, not the faces, decides whether there is anything here: an org-owned
  // experiment can have collaborators and no creditable contributor among them.
  if (collaboratorCount === 0) {
    return <p className="text-sm text-muted-foreground">{t("sharing.noCollaboratorsYet")}</p>;
  }

  const visible = contributors.slice(0, MAX_VISIBLE_AVATARS);
  // Clamped: the two sets are computed apart, and a "+-1" bubble is worse than none.
  const remainder = Math.max(0, collaboratorCount - visible.length);

  return (
    <IntentLink
      href={href}
      className="group -mx-2 -my-1 flex items-center gap-3 rounded-md px-2 py-1 transition-colors hover:bg-muted/50"
    >
      {/* No stack at all when nothing may be credited: a lone "+3" bubble beside no
          faces reads as three hidden people rather than as the total. */}
      {visible.length > 0 && (
        <div className="flex -space-x-2">
          {visible.map((contributor) => (
            <UserAvatar
              key={contributor.userId}
              avatarUrl={contributor.avatarUrl}
              name={ownName(contributor) ?? ""}
              className="h-6 w-6 bg-muted text-[10px] ring-2 ring-background"
            />
          ))}
          {remainder > 0 && (
            <div className="flex h-6 w-6 items-center justify-center rounded-full bg-muted text-[10px] font-semibold text-muted-foreground ring-2 ring-background">
              +{remainder}
            </div>
          )}
        </div>
      )}
      <span className="text-sm text-muted-foreground transition-colors group-hover:text-foreground">
        {t("sharing.collaboratorCount", { count: collaboratorCount })}
      </span>
    </IntentLink>
  );
}
