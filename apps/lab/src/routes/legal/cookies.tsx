import { createFileRoute } from "@tanstack/react-router";
import source from "../../../content/legal/cookies.md?raw";
import { CookieSettingsButton } from "../../components/analytics-consent";
import { LegalPage, legalPageHead } from "../../components/legal/legal-page";

export const Route = createFileRoute("/legal/cookies")({
	head: () => legalPageHead(source),
	component: () => (
		<LegalPage source={source} actions={<CookieSettingsButton />} />
	),
});
