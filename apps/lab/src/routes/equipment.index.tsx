import { createFileRoute, Link } from "@tanstack/react-router";

import { PageIntro, Section } from "../components/marketing.tsx";
import { PublicLayout } from "../components/public-layout.tsx";
import { Markdown } from "../lib/markdown.tsx";
import { equipmentCopy as copy } from "../lib/marketing-content.ts";
import { products } from "../lib/product-content.ts";
import { publicMeta } from "../lib/public-meta.ts";

export const Route = createFileRoute("/equipment/")({
  head: () => publicMeta(copy.data.title, copy.data.description),
  component: Equipment,
});

function Equipment() {
  return (
    <PublicLayout>
      <main className="space-y-0">
        <PageIntro eyebrow={copy.data.eyebrow} title={copy.data.heroTitle}>
          <p>{copy.data.introduction}</p>
        </PageIntro>
        <Section className="mt-12">
          <ul className="grid gap-px overflow-hidden rounded-xl border bg-border sm:grid-cols-2">
            {products.map((product) => (
              <li key={product.slug} className="bg-card p-6 sm:p-8">
                <h2 className="text-3xl font-medium tracking-tight">{product.data.name}</h2>
                <p className="mt-5 text-lg leading-relaxed">{product.data.description}</p>
                <Link
                  to="/equipment/$slug"
                  params={{ slug: product.slug }}
                  className="mt-6 inline-block font-medium text-primary underline underline-offset-4"
                >
                  {copy.data.productCta} {product.data.name}
                </Link>
              </li>
            ))}
          </ul>
          <Markdown className="mt-7 max-w-3xl">{copy.content}</Markdown>
        </Section>
      </main>
    </PublicLayout>
  );
}
