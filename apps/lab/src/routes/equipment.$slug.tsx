import { createFileRoute, Link, notFound } from "@tanstack/react-router";
import { PageIntro, Section } from "../components/marketing";
import { PublicLayout } from "../components/public-layout";
import { Button } from "../components/ui/button";
import { Markdown } from "../lib/markdown";
import { equipmentCopy as copy } from "../lib/marketing-content";
import { products } from "../lib/product-content";
import { publicMeta } from "../lib/public-meta";

export const Route = createFileRoute("/equipment/$slug")({
	loader: ({ params }) => {
		const product = products.find((product) => product.slug === params.slug);
		if (!product) throw notFound();
		return product;
	},
	head: ({ loaderData }) =>
		loaderData
			? publicMeta(loaderData.data.name, loaderData.data.description)
			: publicMeta(copy.data.title, copy.data.description),
	component: Product,
});

function Product() {
	const product = Route.useLoaderData();
	return (
		<PublicLayout>
			<main className="space-y-0">
				<PageIntro eyebrow={copy.data.eyebrow} title={product.data.name}>
					<p>{product.data.description}</p>
					<Button asChild size="lg">
						<a href={`/proposals/new?instrument=${product.slug}`}>
							{copy.data.proposalCta}
						</a>
					</Button>
				</PageIntro>
				<Section className="mt-12">
					<Markdown className="max-w-3xl prose-h2:text-3xl prose-p:text-lg">
						{product.content}
					</Markdown>
					<Link
						to="/equipment"
						className="mt-8 inline-block font-medium text-primary underline underline-offset-4"
					>
						{copy.data.backCta}
					</Link>
				</Section>
			</main>
		</PublicLayout>
	);
}
