import { ListProtocols } from "@/components/list-protocols";
import type { ResourcePageProps } from "@/components/resource-list/resource-list-page";
import {
  ResourceListPage,
  resourcePageMetadata,
} from "@/components/resource-list/resource-list-page";
import { protocolsListQuery } from "@/hooks/resource-list-queries";

export const generateMetadata = resourcePageMetadata("protocols.title");

export default async function ProtocolPage({ searchParams }: ResourcePageProps) {
  return (
    <ResourceListPage
      kind="protocol"
      params={await searchParams}
      filter="family"
      query={protocolsListQuery}
    >
      <ListProtocols />
    </ResourceListPage>
  );
}
