import { resourcePageMetadata } from "@/components/resource-list/resource-list-page";
import { PrefetchedQueries } from "@/components/server-prefetch/prefetched-queries";
import { organizationsListQuery } from "@/hooks/resource-list-queries";
import { auth } from "~/app/actions/auth";

import OrganizationsListContent from "./organizations-list-content";

interface OrganizationsPageProps {
  params: Promise<{ locale: string }>;
  searchParams: Promise<{ q?: string; sort?: string; type?: string }>;
}

export const generateMetadata = resourcePageMetadata("organizations.title");

/** Render the directory with server prefetching only when `q`, `sort`, and `type` are empty or absent. */
export default async function OrganizationsPage({ searchParams }: OrganizationsPageProps) {
  // Only the unfiltered, unsearched, unsorted directory is fetched ahead; other views come from the client.
  const [{ q, sort, type }, session] = await Promise.all([searchParams, auth()]);
  const isDefaultView = !q && !sort && !type;

  return (
    <PrefetchedQueries
      queries={(utils) =>
        isDefaultView ? [organizationsListQuery(utils, session?.user.id, { scope: "all" })] : []
      }
    >
      <OrganizationsListContent />
    </PrefetchedQueries>
  );
}
