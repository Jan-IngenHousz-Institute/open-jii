import { withPrincipal } from "@/hooks/principal-query-key";
import { orpc } from "@/lib/orpc";
import type { QueryClient } from "@tanstack/react-query";

import type { OrganizationProfile } from "@repo/api/domains/organization/organization.schema";

/**
 * A ROR write answers with the saved profile: it is stored as is, and the directory and the
 * global search, which shows an organization's type, are re-read.
 */
export async function storeRorWrite(
  queryClient: QueryClient,
  userId: string | undefined,
  profile: OrganizationProfile,
): Promise<void> {
  const detailKey = withPrincipal(
    orpc.organizations.getOrganization.queryKey({ input: { id: profile.id } }),
    userId,
  );
  await queryClient.cancelQueries({ queryKey: detailKey });
  queryClient.setQueryData(detailKey, profile);
  await Promise.all([
    queryClient.invalidateQueries({ queryKey: orpc.organizations.listOrganizations.key() }),
    queryClient.invalidateQueries({ queryKey: orpc.search.globalSearch.key() }),
  ]);
}
