import { orpc } from "@/lib/orpc";
import type { QueryKey, UseQueryOptions } from "@tanstack/react-query";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { useState } from "react";

import type { MacroLanguage } from "@repo/api/domains/macro/macro.schema";
import type { ListResponse } from "@repo/api/shared/listing";
import { listItems } from "@repo/api/shared/listing";

import { macrosListQuery, protocolsListQuery, workbooksListQuery } from "./resource-list-queries";
import { useDebounce } from "./useDebounce";

/** Only browse a closed picker when its trigger needs the selected row. */
function usePickerSearch<T, K extends QueryKey = QueryKey>(
  query: (
    search?: string,
  ) => Pick<UseQueryOptions<ListResponse<T>, Error, ListResponse<T>, K>, "queryKey" | "queryFn">,
  loadWhenClosed: boolean,
) {
  const [open, setOpen] = useState(false);
  const [search, setSearch] = useState("");
  const trimmed = search.trim();
  const [term] = useDebounce(trimmed);
  const result = useQuery({
    ...query(term || undefined),
    enabled: open || loadWhenClosed,
    select: listItems<T>,
  });

  return {
    open,
    setOpen,
    search,
    setSearch,
    data: result.data,
    error: result.error,
    refetch: result.refetch,
    isPending: result.isPending,
    isSearching: trimmed !== term || result.isFetching,
  };
}

export type PickerSearch<T> = ReturnType<typeof usePickerSearch<T>>;

export function useMacroPicker({
  value,
  language,
}: { value?: string; language?: MacroLanguage } = {}) {
  return usePickerSearch((search) => macrosListQuery(orpc, { search, language }), !!value);
}

export function useProtocolPicker(value?: string) {
  return usePickerSearch((search) => protocolsListQuery(orpc, { search }), !!value);
}

export function useWorkbookPicker(value?: string) {
  return usePickerSearch(
    (search) => ({ ...workbooksListQuery(orpc, { search }), placeholderData: keepPreviousData }),
    !!value,
  );
}
