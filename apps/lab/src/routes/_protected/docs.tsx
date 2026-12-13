import { createFileRoute } from "@tanstack/react-router";

import guide from "../../../content/guide/user-guide.md?raw";
import { Markdown, parseMarkdown } from "../../lib/markdown.tsx";

const { data, content } = parseMarkdown(guide);

export const Route = createFileRoute("/_protected/docs")({
  component: UserGuide,
});

function UserGuide() {
  return (
    <main className="mx-auto max-w-3xl space-y-6">
      <header className="space-y-2">
        <h1>{data.title}</h1>
        <p className="text-sm text-muted-foreground">
          Version {data.version}. Updated {data.last_updated}.
        </p>
      </header>
      <Markdown>{content}</Markdown>
    </main>
  );
}
