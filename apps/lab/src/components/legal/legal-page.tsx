import { Link } from "@tanstack/react-router";
import type { ReactNode } from "react";

import { legalLinks } from "../../lib/legal.ts";
import { Markdown, parseMarkdown } from "../../lib/markdown.tsx";
import { PublicLayout } from "../public-layout.tsx";

export function legalPageHead(source: string) {
  const { data } = parseMarkdown(source);
  return {
    meta: [
      { title: `${data.title} | openJII Lab` },
      { name: "description", content: data.description },
    ],
  };
}

export function LegalPage({ source, actions }: { source: string; actions?: ReactNode }) {
  const { data, content } = parseMarkdown(source);
  return (
    <PublicLayout>
      <main id="main-content" className="mx-auto w-full max-w-4xl px-4 py-12 sm:px-6 sm:py-16">
        <header className="mb-8 space-y-4">
          <h1 className="text-3xl font-semibold tracking-tight sm:text-4xl">{data.title}</h1>
          <p className="max-w-prose text-lg text-muted-foreground">{data.description}</p>
          <p className="text-sm text-muted-foreground">
            Version {data.version} · Last updated {data.last_updated}
          </p>
          {data.legal_review_status && (
            <p className="rounded-lg border border-border bg-muted p-4 text-sm font-medium">
              {data.legal_review_status}
            </p>
          )}
        </header>
        <nav aria-label="Legal pages" className="mb-10 flex flex-wrap gap-x-5 gap-y-3 text-sm">
          {legalLinks.map(({ to, label }) => (
            <Link
              key={to}
              to={to}
              className="underline underline-offset-4"
              activeProps={{
                "aria-current": "page",
                className: "font-semibold",
              }}
            >
              {label}
            </Link>
          ))}
        </nav>
        {actions && <div className="mb-8 empty:hidden">{actions}</div>}
        <Markdown>{content}</Markdown>
      </main>
    </PublicLayout>
  );
}
