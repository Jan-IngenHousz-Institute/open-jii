import { createFileRoute } from "@tanstack/react-router";

import { AccessLink, PageIntro, Section } from "../components/marketing.tsx";
import { PublicLayout } from "../components/public-layout.tsx";
import { Markdown } from "../lib/markdown.tsx";
import { aboutCopy as copy } from "../lib/marketing-content.ts";
import { publicMeta } from "../lib/public-meta.ts";
export const Route = createFileRoute("/about")({
  head: () => publicMeta(copy.data.title, copy.data.description),
  component: About,
});
function About() {
  const c = copy.data;
  return (
    <PublicLayout>
      <main className="space-y-0">
        <PageIntro eyebrow={c.eyebrow} title={c.heroTitle}>
          <p>{c.introduction}</p>
          <p className="font-medium">{c.admission}</p>
        </PageIntro>
        <Section className="mt-12">
          <div className="grid gap-10 lg:grid-cols-2">
            <div>
              <h2 className="text-3xl font-medium tracking-tight">{c.instituteTitle}</h2>
              <p className="mt-5 text-lg leading-relaxed">{c.instituteBody}</p>
              <a
                href="https://jii.org"
                className="mt-6 inline-block font-medium text-primary underline underline-offset-4"
              >
                {c.instituteCta}
              </a>
            </div>
            <div>
              <h2 className="text-3xl font-medium tracking-tight">{c.familyTitle}</h2>
              <p className="mt-5 text-lg leading-relaxed">{c.familyBody}</p>
              <div className="mt-6 flex flex-wrap gap-6">
                <a
                  href="https://openjii.org"
                  className="font-medium text-primary underline underline-offset-4"
                >
                  {c.platformCta}
                </a>
                <a
                  href="https://docs.openjii.org"
                  className="font-medium text-primary underline underline-offset-4"
                >
                  {c.docsCta}
                </a>
              </div>
            </div>
          </div>
        </Section>
        <Section>
          <Markdown className="mb-7 max-w-2xl prose-h2:text-3xl prose-p:text-lg">
            {copy.content}
          </Markdown>
          <AccessLink />
        </Section>
      </main>
    </PublicLayout>
  );
}
