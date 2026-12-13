import { createFileRoute } from "@tanstack/react-router";

import source from "../../../content/legal/privacy.md?raw";
import { LegalPage, legalPageHead } from "../../components/legal/legal-page.tsx";

export const Route = createFileRoute("/legal/privacy")({
  head: () => legalPageHead(source),
  component: () => <LegalPage source={source} />,
});
