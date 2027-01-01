import { DocsRow } from "@/components/docs-row";
import { LinkTiles } from "@/components/link-tiles";
import Link from "next/link";

const links = [
  {
    href: "/guide",
    title: "Researcher Guide",
    description: "Measure, analyze, and share your data.",
  },
  { href: "/developers", title: "Developers", description: "Architecture, ADRs, and tooling." },
  { href: "/api", title: "API Reference", description: "REST and MQTT contracts." },
];

export default function NotFound() {
  return (
    <>
      <DocsRow />
      <main className="flex flex-1 flex-col items-center justify-center px-4 py-24 text-center">
        <p className="text-fd-primary font-semibold">404</p>
        <h1 className="mt-2 text-4xl sm:text-5xl">Page not found</h1>
        <p className="text-fd-muted-foreground mt-4 max-w-md">
          That page moved or never existed.{" "}
          <span data-needs-scripts>
            Try the search (press{" "}
            <kbd className="bg-fd-muted whitespace-nowrap rounded border px-1.5 py-0.5 text-xs">
              ⌘/Ctrl K
            </kbd>
            ).{" "}
          </span>
          Pick a starting point below.
        </p>

        <div className="mt-10 w-full max-w-4xl">
          <LinkTiles tiles={links} />
        </div>

        <Link
          href="/"
          className="text-fd-primary mt-10 underline underline-offset-[0.2em] hover:decoration-2"
        >
          Back to the documentation home
        </Link>
      </main>
    </>
  );
}
