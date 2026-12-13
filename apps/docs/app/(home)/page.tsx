import { GITHUB_URL, PLATFORM_URL } from "@/lib/layout.shared";
import Image from "next/image";
import Link from "next/link";

const sections = [
  {
    title: "Researcher Guide",
    href: "/guide",
    description:
      "Create an account, set up an experiment, measure with your MultispeQ, and view, export, and share your data.",
    linkText: "Read the guide",
  },
  {
    title: "Developers",
    href: "/developers",
    description:
      "System architecture, the data pipeline, design decisions (ADRs), the MultispeQ MQTT tool, and how to contribute.",
    linkText: "Explore internals",
  },
  {
    title: "API Reference",
    href: "/api",
    description:
      "The generated REST (OpenAPI) and MQTT (AsyncAPI) contracts, always in sync with the platform code.",
    linkText: "Browse the APIs",
  },
];

const highlights = [
  {
    title: "Measure",
    description:
      "Handheld MultispeQ readings through the offline-first mobile app, plus continuous Ambyte sensor ingestion.",
  },
  {
    title: "Analyze",
    description:
      "Experiment data lands in searchable tables with built-in visualizations, five export formats, and macro-based analysis.",
  },
  {
    title: "Share",
    description:
      "Invite collaborators with clear roles, keep data private under embargo, and publish it openly when you are ready.",
  },
];

export default function HomePage() {
  return (
    <main className="flex flex-1 flex-col items-center px-4 py-16">
      <Image
        src="/img/openjii-docs-lockup.svg"
        alt="openJII Docs"
        width={205}
        height={90}
        className="block dark:hidden"
        priority
      />
      <Image
        src="/img/openjii-docs-lockup-dark.svg"
        alt="openJII Docs"
        width={205}
        height={90}
        className="hidden dark:block"
        priority
      />
      <h1 className="mt-8 max-w-3xl text-center text-4xl font-bold text-fd-foreground sm:text-5xl">
        Open science for photosynthesis research
      </h1>
      <p className="mt-4 max-w-2xl text-center text-lg text-fd-muted-foreground">
        openJII connects your devices, experiments, and data in one open platform. These docs take
        you from your first measurement to shared, analysis-ready datasets.
      </p>

      <div className="mt-8 flex flex-wrap items-center justify-center gap-3">
        <Link
          href="/guide/get-started/quick-start"
          className="rounded-lg bg-fd-primary px-5 py-2.5 text-sm font-semibold text-fd-primary-foreground transition-opacity hover:opacity-90"
        >
          Quick start: first measurement in ~10 minutes
        </Link>
        <a
          href={PLATFORM_URL}
          target="_blank"
          rel="noopener noreferrer"
          className="rounded-lg border border-fd-border px-5 py-2.5 text-sm font-semibold text-fd-foreground transition-colors hover:border-fd-primary"
        >
          Open the platform
        </a>
      </div>

      <div className="mt-16 grid w-full max-w-4xl gap-6 sm:grid-cols-3">
        {highlights.map((item) => (
          <div key={item.title} className="text-center sm:text-left">
            <h2 className="text-lg font-semibold text-fd-primary">{item.title}</h2>
            <p className="mt-2 text-sm text-fd-muted-foreground">{item.description}</p>
          </div>
        ))}
      </div>

      <div className="mt-16 grid w-full max-w-4xl gap-6 sm:grid-cols-3">
        {sections.map((section) => (
          <Link
            key={section.href}
            href={section.href}
            className="group flex flex-col rounded-xl border border-fd-border bg-fd-card p-6 text-left transition-colors hover:border-fd-primary"
          >
            <span className="text-xl font-semibold text-fd-card-foreground">{section.title}</span>
            <span className="mt-2 flex-1 text-sm text-fd-muted-foreground">
              {section.description}
            </span>
            <span className="mt-4 text-sm font-medium text-fd-primary group-hover:underline">
              {section.linkText} →
            </span>
          </Link>
        ))}
      </div>

      <p className="mt-16 text-sm text-fd-muted-foreground">
        openJII is open source:{" "}
        <a
          href={GITHUB_URL}
          target="_blank"
          rel="noopener noreferrer"
          className="text-fd-primary hover:underline"
        >
          star or contribute on GitHub
        </a>
        .
      </p>
    </main>
  );
}
