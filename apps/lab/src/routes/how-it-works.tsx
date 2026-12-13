import { createFileRoute } from "@tanstack/react-router";

import { AccessLink, BorrowingSteps, PageIntro, Section } from "../components/marketing.tsx";
import { PublicLayout } from "../components/public-layout.tsx";
import { Markdown } from "../lib/markdown.tsx";
import { howCopy as copy } from "../lib/marketing-content.ts";
import { publicMeta } from "../lib/public-meta.ts";
export const Route = createFileRoute("/how-it-works")({
  head: () => publicMeta(copy.data.title, copy.data.description),
  component: HowItWorks,
});
function HowItWorks() {
  const c = copy.data;
  return (
    <PublicLayout>
      <main className="space-y-0">
        <PageIntro eyebrow={c.eyebrow} title={c.heroTitle}>
          <p>{c.introduction}</p>
          <p className="font-medium">{c.admission}</p>
          <AccessLink />
        </PageIntro>
        <Section className="mt-12">
          <h2 className="text-3xl font-medium tracking-tight">{c.stepsTitle}</h2>
          <BorrowingSteps />
        </Section>
        <Section id="propose">
          <Markdown className="max-w-3xl prose-h2:text-3xl prose-p:text-lg">
            {copy.content}
          </Markdown>
        </Section>
      </main>
    </PublicLayout>
  );
}
