import { ListMacros } from "@/components/list-macros";
import type { ResourcePageProps } from "@/components/resource-list/resource-list-page";
import {
  ResourceListPage,
  resourcePageMetadata,
} from "@/components/resource-list/resource-list-page";
import { macrosListQuery } from "@/hooks/resource-list-queries";

export const generateMetadata = resourcePageMetadata("macros.title", "macro");

export default async function MacroPage({ searchParams }: ResourcePageProps) {
  return (
    <ResourceListPage
      kind="macro"
      params={await searchParams}
      filter="language"
      query={macrosListQuery}
    >
      <ListMacros />
    </ResourceListPage>
  );
}
