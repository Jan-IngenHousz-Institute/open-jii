import { ListWorkbooks } from "@/components/list-workbooks";
import type { ResourcePageProps } from "@/components/resource-list/resource-list-page";
import {
  ResourceListPage,
  resourcePageMetadata,
} from "@/components/resource-list/resource-list-page";
import { workbooksListQuery } from "@/hooks/resource-list-queries";

export const generateMetadata = resourcePageMetadata("workbooks.title", "workbook");

export default async function WorkbookPage({ searchParams }: ResourcePageProps) {
  return (
    <ResourceListPage kind="workbook" params={await searchParams} query={workbooksListQuery}>
      <ListWorkbooks />
    </ResourceListPage>
  );
}
