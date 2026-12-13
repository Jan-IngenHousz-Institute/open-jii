import { createFileRoute } from "@tanstack/react-router";
import source from "../../../content/legal/terms.md?raw";
import { LegalPage, legalPageHead } from "../../components/legal/legal-page";

export const Route = createFileRoute("/legal/terms")({
	head: () => legalPageHead(source),
	component: () => <LegalPage source={source} />,
});
