import { ListExperiments } from "@/components/list-experiments";
import type { ResourcePageProps } from "@/components/resource-list/resource-list-page";
import {
  ResourceListPage,
  resourcePageMetadata,
} from "@/components/resource-list/resource-list-page";
import { experimentsListQuery } from "@/hooks/resource-list-queries";

export const generateMetadata = resourcePageMetadata("experiments.title");

export default async function ExperimentPage({ searchParams }: ResourcePageProps) {
  return (
    <ResourceListPage
      kind="experiment"
      params={await searchParams}
      filter="status"
      query={experimentsListQuery}
    >
      <ListExperiments />
    </ResourceListPage>
  );
}
