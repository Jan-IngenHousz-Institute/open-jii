import { createFileRoute } from "@tanstack/react-router";
import { HomePage } from "../components/marketing";
import { PublicLayout } from "../components/public-layout";
import { homeCopy } from "../lib/marketing-content";
import { publicMeta } from "../lib/public-meta";

export const Route = createFileRoute("/")({
	head: () => publicMeta(homeCopy.data.title, homeCopy.data.description),
	component: () => (
		<PublicLayout>
			<HomePage />
		</PublicLayout>
	),
});
