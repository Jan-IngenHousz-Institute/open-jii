import { Link } from "@tanstack/react-router";
import type { ReactNode } from "react";

import { Button } from "@repo/ui/components/button";

import { Markdown } from "../lib/markdown.tsx";
import { borrowingCopy, homeCopy, navigationCopy } from "../lib/marketing-content.ts";

// Hand-adapted from Tailwind Plus Radiant: framed sections, inset gradient,
// and screenshot frame. Uses the application's openJII tokens and UI kit.
export function Section({
  children,
  className = "",
  id,
}: {
  children: ReactNode;
  className?: string;
  id?: string;
}) {
  return (
    <section id={id} className={`relative scroll-mt-24 border-t px-1 py-12 sm:py-20 ${className}`}>
      <span aria-hidden="true" className="absolute -top-3 left-0 text-xl text-primary">
        +
      </span>
      {children}
    </section>
  );
}
export function PageIntro({
  eyebrow,
  title,
  children,
}: {
  eyebrow: string;
  title: string;
  children: ReactNode;
}) {
  return (
    <div className="relative rounded-2xl border bg-linear-135 from-secondary via-background to-accent px-6 py-12 sm:px-12 sm:py-20">
      <p className="text-sm font-medium text-primary">{eyebrow}</p>
      <h1 className="mt-5 max-w-4xl text-4xl leading-tight font-medium tracking-tight text-balance sm:text-6xl">
        {title}
      </h1>
      <div className="mt-6 max-w-2xl space-y-4 text-lg leading-relaxed">{children}</div>
    </div>
  );
}
export function AccessLink() {
  return (
    <Button asChild size="lg">
      <Link to="/dashboard" preload={false}>
        {navigationCopy.openLab}
      </Link>
    </Button>
  );
}
export const borrowingSteps = [1, 2, 3, 4].map((i) => ({
  title: borrowingCopy[`step${i}Title`],
  text: borrowingCopy[`step${i}Body`],
}));
export function BorrowingSteps() {
  return (
    <ol className="mt-8 grid gap-px overflow-hidden rounded-xl border bg-border sm:grid-cols-2 lg:grid-cols-4">
      {borrowingSteps.map((step, i) => (
        <li key={step.title} className="bg-card p-6 sm:p-8">
          <span className="font-mono text-sm text-primary">0{i + 1}</span>
          <h3 className="mt-6 text-lg font-medium">{step.title}</h3>
          <p className="mt-3 text-sm leading-relaxed">{step.text}</p>
        </li>
      ))}
    </ol>
  );
}
function Screenshot({
  name,
  alt,
  caption,
  lazy = false,
}: {
  name: string;
  alt: string;
  caption: string;
  lazy?: boolean;
}) {
  return (
    <figure className="mt-10">
      <div className="rounded-xl border bg-muted p-2 shadow-lg sm:p-3">
        <img
          src={`/images/${name}-light.png`}
          width="1440"
          height="1000"
          alt={alt}
          className="w-full rounded-lg border dark:hidden"
          loading={lazy ? "lazy" : undefined}
        />
        <img
          src={`/images/${name}-dark.png`}
          width="1440"
          height="1000"
          alt={alt}
          className="hidden w-full rounded-lg border dark:block"
          loading="lazy"
        />
      </div>
      <figcaption className="mt-4 text-sm">{caption}</figcaption>
    </figure>
  );
}
export function RegisterScreenshot() {
  return (
    <Screenshot
      name="register"
      alt={homeCopy.data.screenshotAlt}
      caption={homeCopy.data.screenshotCaption}
    />
  );
}
export function HomePage() {
  return (
    <main className="space-y-0 py-4 md:py-6">
      <PageIntro eyebrow={homeCopy.data.eyebrow} title={homeCopy.data.heroTitle}>
        <p>{homeCopy.data.introduction}</p>
        <p className="font-medium">{homeCopy.data.admission}</p>
        <div className="flex flex-wrap items-center gap-5 pt-3">
          <AccessLink />
          <Link to="/equipment" className="text-base font-medium underline underline-offset-4">
            {homeCopy.data.equipmentCta}
          </Link>
          <Link to="/how-it-works" className="text-base font-medium underline underline-offset-4">
            {homeCopy.data.secondaryCta}
          </Link>
        </div>
      </PageIntro>
      <Section className="mt-12 sm:mt-20">
        <div className="grid gap-8 lg:grid-cols-2">
          <h2 className="max-w-lg text-3xl font-medium tracking-tight sm:text-4xl">
            {homeCopy.data.registerTitle}
          </h2>
          <p className="max-w-xl text-lg leading-relaxed">{homeCopy.data.registerBody}</p>
        </div>
        <RegisterScreenshot />
        <p className="mt-6 max-w-2xl text-sm leading-relaxed">{homeCopy.data.telemetryNote}</p>
      </Section>
      <Section>
        <div className="grid gap-8 lg:grid-cols-2">
          <div>
            <p className="text-sm font-medium text-primary">{homeCopy.data.proposalEyebrow}</p>
            <h2 className="mt-4 max-w-lg text-3xl font-medium tracking-tight sm:text-4xl">
              {homeCopy.data.proposalTitle}
            </h2>
          </div>
          <div className="max-w-xl space-y-5 text-lg leading-relaxed">
            <p>{homeCopy.data.proposalBody}</p>
            <p>{homeCopy.data.proposalReview}</p>
            <Link
              to="/how-it-works"
              hash="propose"
              className="inline-block text-base font-medium text-primary underline underline-offset-4"
            >
              {homeCopy.data.proposalCta}
            </Link>
          </div>
        </div>
        <Screenshot
          name="proposal-kit"
          alt={homeCopy.data.proposalScreenshotAlt}
          caption={homeCopy.data.proposalScreenshotCaption}
          lazy
        />
      </Section>
      <Section>
        <p className="text-sm font-medium text-primary">{homeCopy.data.stepsEyebrow}</p>
        <h2 className="mt-4 text-3xl font-medium tracking-tight sm:text-4xl">
          {homeCopy.data.stepsTitle}
        </h2>
        <BorrowingSteps />
      </Section>
      <Section>
        <div className="grid gap-8 lg:grid-cols-2">
          <div>
            <p className="text-sm font-medium text-primary">{homeCopy.data.seedsEyebrow}</p>
            <h2 className="mt-4 max-w-lg text-3xl font-medium tracking-tight sm:text-4xl">
              {homeCopy.data.seedsTitle}
            </h2>
          </div>
          <div className="max-w-xl space-y-5 text-lg leading-relaxed">
            <p>{homeCopy.data.seedsBody}</p>
            <p className="text-base font-medium">{homeCopy.data.seedsNote}</p>
          </div>
        </div>
        <Screenshot
          name="seed-lot"
          alt={homeCopy.data.seedsScreenshotAlt}
          caption={homeCopy.data.seedsScreenshotCaption}
          lazy
        />
      </Section>
      <Section>
        <div className="grid gap-8 lg:grid-cols-2">
          <div>
            <h2 className="text-3xl font-medium tracking-tight sm:text-4xl">
              {homeCopy.data.familyTitle}
            </h2>
            <p className="mt-5 max-w-xl text-lg leading-relaxed">{homeCopy.data.familyBody}</p>
          </div>
          <div className="flex flex-col items-start justify-center gap-5">
            <a
              href="https://openjii.org"
              className="font-medium text-primary underline underline-offset-4"
            >
              {homeCopy.data.platformCta}
            </a>
            <a
              href="https://docs.openjii.org"
              className="font-medium text-primary underline underline-offset-4"
            >
              {homeCopy.data.docsCta}
            </a>
            <Link to="/about" className="font-medium text-primary underline underline-offset-4">
              {homeCopy.data.aboutCta}
            </Link>
          </div>
        </div>
      </Section>
      <Section>
        <div className="rounded-2xl border bg-secondary p-6 sm:p-12">
          <h2 className="text-3xl font-medium tracking-tight">{homeCopy.data.closingTitle}</h2>
          <Markdown className="mt-5 mb-7 max-w-xl">{homeCopy.content}</Markdown>
          <AccessLink />
        </div>
      </Section>
    </main>
  );
}
