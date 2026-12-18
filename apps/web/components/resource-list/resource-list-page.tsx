import { ResourceMetricsSummary } from "@/components/metrics/resource-metrics-summary";
import { PageContainer } from "@/components/page-container";
import { PrefetchedQueries } from "@/components/server-prefetch/prefetched-queries";
import type { PrefetchOptions } from "@/components/server-prefetch/prefetched-queries";
import type { QueryUtils } from "@/lib/orpc";
import type { Metadata } from "next";
import type { ReactNode } from "react";

import type { ResourceKind } from "@repo/api/domains/metrics/metrics.schema";
import type { Namespace } from "@repo/i18n";
import initTranslations from "@repo/i18n/server";

export interface ResourcePageProps {
  params: Promise<{ locale: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}

export function resourcePageMetadata(title: string, namespace: Namespace = "common") {
  return async ({ params }: Pick<ResourcePageProps, "params">): Promise<Metadata> => {
    const { locale } = await params;
    const { t } = await initTranslations({ locale, namespaces: [namespace] });
    return { title: t(title) };
  };
}

interface ResourceListPageProps {
  children: ReactNode;
  kind?: ResourceKind;
  params: Awaited<ResourcePageProps["searchParams"]>;
  filter?: "language" | "family" | "status";
  query: (utils: QueryUtils, input: { page: number }) => PrefetchOptions;
}

/** Prefetch only the default view. The client owns URL parsing for all other views. */
export function ResourceListPage({ children, kind, params, filter, query }: ResourceListPageProps) {
  const { q, sort, visibility, page } = params;
  const isDefault =
    !q && !sort && !visibility && (!page || page === "1") && !(filter && params[filter]);
  return (
    <PageContainer width="fluid" className="space-y-6">
      {kind && <ResourceMetricsSummary kind={kind} />}
      <PrefetchedQueries queries={(utils) => (isDefault ? [query(utils, { page: 1 })] : [])}>
        {children}
      </PrefetchedQueries>
    </PageContainer>
  );
}
