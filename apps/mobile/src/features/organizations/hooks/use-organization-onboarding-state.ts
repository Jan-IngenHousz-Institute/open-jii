import { useQuery } from "@tanstack/react-query";
import { useMemo } from "react";
import { useSession } from "~/features/auth/hooks/use-session";
import { deriveOnboardingState } from "~/features/organizations/domain/membership";
import { organizationDirectoryQuery } from "~/shared/api/directory-queries";

export function useOrganizationOnboardingState() {
  const { user } = useSession();
  const related = useQuery(organizationDirectoryQuery(user?.id, { scope: "related" }));

  const hasRelated = related.data !== undefined;
  const isMember = related.data?.rows.some((o) => o.membershipStatus === "member") ?? false;

  // `related` filters on membership, so it can never carry a pending request.
  // Only the unfiltered directory can, which is why the wide fetch exists at
  // all; it waits until the cheap query has ruled membership out.
  const directoryEnabled = hasRelated && !isMember;
  const directory = useQuery(organizationDirectoryQuery(user?.id, { enabled: directoryEnabled }));

  const state = useMemo(() => {
    if (isMember) return { kind: "member" } as const;
    if (!hasRelated || !directory.data) return undefined;
    return deriveOnboardingState(directory.data.rows);
  }, [isMember, hasRelated, directory.data]);

  return {
    state,
    isLoading: related.isLoading || (directoryEnabled && directory.isLoading),
    error: related.error ?? directory.error,
    isPaused: related.isPaused || directory.isPaused,
  };
}
