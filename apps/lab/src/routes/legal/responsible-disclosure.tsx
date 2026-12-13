import { createFileRoute } from "@tanstack/react-router";

import source from "../../../content/legal/responsible-disclosure.md?raw";
import { LegalPage, legalPageHead } from "../../components/legal/legal-page.tsx";

export const Route = createFileRoute("/legal/responsible-disclosure")({
  head: () => legalPageHead(source),
  component: () => <LegalPage source={source} />,
});
