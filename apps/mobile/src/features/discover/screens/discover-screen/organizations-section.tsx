import { useQuery } from "@tanstack/react-query";
import { router } from "expo-router";
import React from "react";
import { OrganizationCard } from "~/features/discover/components/organization-card";
import { organizationDirectoryQuery } from "~/shared/api/directory-queries";

import { DiscoverResults } from "./discover-results";
import type { DiscoverSectionProps } from "./discover-results";

function openOrganization(id: string) {
  router.push({ pathname: "/organizations/[id]", params: { id } });
}

export function OrganizationsSection(props: DiscoverSectionProps) {
  const query = useQuery(organizationDirectoryQuery({ search: props.search }));
  return (
    <DiscoverResults
      {...props}
      namespace="organizations"
      query={query}
      renderItem={({ item }) => <OrganizationCard organization={item} onPress={openOrganization} />}
    />
  );
}
