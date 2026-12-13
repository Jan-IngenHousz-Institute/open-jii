import { createFileRoute } from "@tanstack/react-router";

import { PageIntro, Section } from "../components/marketing.tsx";
import { PublicLayout } from "../components/public-layout.tsx";
import { Markdown } from "../lib/markdown.tsx";
import { contactCopy as copy } from "../lib/marketing-content.ts";
import { publicMeta } from "../lib/public-meta.ts";
import { SERVICE_CONTACT_EMAIL } from "../lib/service-contact.ts";
export const Route = createFileRoute("/contact")({
  head: () => publicMeta(copy.data.title, copy.data.description),
  component: Contact,
});
function Contact() {
  const c = copy.data;
  return (
    <PublicLayout>
      <main className="space-y-0">
        <PageIntro eyebrow={c.eyebrow} title={c.heroTitle}>
          <p>{c.introduction}</p>
          <a
            className="inline-block font-medium break-all text-primary underline underline-offset-4"
            href={`mailto:${SERVICE_CONTACT_EMAIL}`}
          >
            {SERVICE_CONTACT_EMAIL}
          </a>
        </PageIntro>
        <Section className="mt-12">
          <Markdown className="max-w-3xl prose-h2:text-3xl prose-p:text-lg">
            {copy.content}
          </Markdown>
          <a
            href={`mailto:${SERVICE_CONTACT_EMAIL}?subject=openJII%20Lab%20security%20report`}
            className="mt-6 inline-block font-medium text-primary underline underline-offset-4"
          >
            {c.securityCta}
          </a>
        </Section>
      </main>
    </PublicLayout>
  );
}
