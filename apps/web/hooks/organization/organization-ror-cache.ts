import { withPrincipal } from "@/hooks/principal-query-key";
import { orpc } from "@/lib/orpc";
import type { QueryClient } from "@tanstack/react-query";

import type { OrganizationProfile } from "@repo/api/domains/organization/organization.schema";

/** A ROR write answers with the saved profile: it is stored as is, and the directory re-read. */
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
  await queryClient.invalidateQueries({ queryKey: orpc.organizations.listOrganizations.key() });
}
