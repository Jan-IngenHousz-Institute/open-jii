import { useQuery } from "@tanstack/react-query";
import { lists } from "~/shared/api/list-queries";
import { ellipsize } from "~/shared/utils/ellipsize";
import { extractTextFromHTML } from "~/shared/utils/extract-text-from-html";

import { listItems } from "@repo/api/shared/listing";

export function useProtocols() {
  const { data, isLoading, error } = useQuery(
    lists.protocols.listProtocols.queryOptions({
      input: {},
      networkMode: "offlineFirst",
    }),
  );

  const options = listItems(data).map((item) => ({
    value: item.id,
    label: item.name,
    description: item.description
      ? ellipsize(extractTextFromHTML(item.description), 100)
      : undefined,
    code: item.code,
  }));

  return { protocols: options, isLoading, error };
}
