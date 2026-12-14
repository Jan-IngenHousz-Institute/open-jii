import type { ResourceKind } from "@repo/api/domains/metrics/metrics.schema";

type OverviewSection = `${ResourceKind}s` | "organizations";

interface OverviewOptions {
  empty: string;
  placeholder?: string;
  clearLabel?: string;
  loadingLabel?: string;
  searchLabel?: string;
  autoFocus?: boolean;
  errorMessage?: string;
  detailSection?: "experiments-archive";
}

export function overviewProps(
  section: OverviewSection,
  locale: string,
  t: (key: string) => string,
  options: OverviewOptions,
) {
  return {
    getRowKey: (row: { id: string }) => row.id,
    getRowHref: (row: { id: string }) =>
      `/${locale}/platform/${options.detailSection ?? section}/${row.id}`,
    searchInput: {
      placeholder: options.placeholder ?? t(`${section}.searchPlaceholder`),
      clearLabel: options.clearLabel ?? t(`${section}.clearSearch`),
      loadingLabel: options.loadingLabel ?? t("common.loading"),
      "aria-label": options.searchLabel,
      autoFocus: options.autoFocus,
    },
    errorMessage: options.errorMessage ?? t(`${section}.errorLoading`),
    emptyMessages: {
      filtered: t(`${section}.noFilterMatches`),
      searched: t(`${section}.noMatches`),
      empty: options.empty,
    },
  };
}
