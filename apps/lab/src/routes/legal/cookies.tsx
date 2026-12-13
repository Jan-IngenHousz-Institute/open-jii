import { createFileRoute } from "@tanstack/react-router";
import source from "../../../content/legal/cookies.md?raw";
import { CookieSettingsButton } from "../../components/analytics-consent.tsx";
import { LegalPage, legalPageHead } from "../../components/legal/legal-page.tsx";

export const Route = createFileRoute("/legal/cookies")({
	head: () => legalPageHead(source),
	component: () => (
		<LegalPage source={source} actions={<CookieSettingsButton />} />
	),
});
