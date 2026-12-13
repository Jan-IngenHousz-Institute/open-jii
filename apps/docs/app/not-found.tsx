import { baseOptions } from "@/lib/layout.shared";
import { HomeLayout } from "fumadocs-ui/layouts/home";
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
    <HomeLayout {...baseOptions()}>
      <main className="flex flex-1 flex-col items-center justify-center px-4 py-24 text-center">
        <p className="text-sm font-semibold tracking-wide text-fd-primary uppercase">404</p>
        <h1 className="mt-2 text-3xl font-bold text-fd-foreground sm:text-4xl">Page not found</h1>
        <p className="mt-4 max-w-md text-fd-muted-foreground">
          That page moved or never existed. Try the search (press{" "}
          <kbd className="rounded border bg-fd-muted px-1.5 py-0.5 text-xs">⌘/Ctrl K</kbd>) or pick
          a starting point below.
        </p>

        <div className="mt-10 grid w-full max-w-2xl gap-4 sm:grid-cols-3">
          {links.map((link) => (
            <Link
              key={link.href}
              href={link.href}
              className="rounded-xl border border-fd-border bg-fd-card p-5 text-left transition-colors hover:border-fd-primary"
            >
              <span className="font-semibold text-fd-card-foreground">{link.title}</span>
              <span className="mt-1 block text-sm text-fd-muted-foreground">
                {link.description}
              </span>
            </Link>
          ))}
        </div>

        <Link href="/" className="mt-10 text-sm font-medium text-fd-primary hover:underline">
          Back to the documentation home
        </Link>
      </main>
    </HomeLayout>
  );
}
