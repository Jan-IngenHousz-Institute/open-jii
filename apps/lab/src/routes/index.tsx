import { createFileRoute } from "@tanstack/react-router";

import { HomePage } from "../components/marketing.tsx";
import { PublicLayout } from "../components/public-layout.tsx";
import { homeCopy } from "../lib/marketing-content.ts";
import { publicMeta } from "../lib/public-meta.ts";

export const Route = createFileRoute("/")({
  head: () => publicMeta(homeCopy.data.title, homeCopy.data.description),
  component: () => (
    <PublicLayout>
      <HomePage />
    </PublicLayout>
  ),
});
