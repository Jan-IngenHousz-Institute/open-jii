import { ListExperiments } from "@/components/list-experiments";
import type { ResourcePageProps } from "@/components/resource-list/resource-list-page";
import {
  ResourceListPage,
  resourcePageMetadata,
} from "@/components/resource-list/resource-list-page";
import { experimentsListQuery } from "@/hooks/resource-list-queries";

export const generateMetadata = resourcePageMetadata("experiments.archiveTitle");

export default async function ExperimentPage({ searchParams }: ResourcePageProps) {
  return (
    <ResourceListPage
      params={await searchParams}
      query={(utils, input) => experimentsListQuery(utils, { ...input, archived: true })}
    >
      <ListExperiments archived />
    </ResourceListPage>
  );
}
