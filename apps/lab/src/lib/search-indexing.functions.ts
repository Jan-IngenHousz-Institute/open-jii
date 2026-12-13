import { createServerFn } from "@tanstack/react-start";

import { allowSearchIndexing } from "./search-indexing.ts";

export const getSearchIndexing = createServerFn({ method: "GET" }).handler(() =>
  allowSearchIndexing(process.env),
);
