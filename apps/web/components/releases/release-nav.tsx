import { ArrowLeft, ArrowRight } from "lucide-react";
import Link from "next/link";

interface Neighbor {
  slug: string;
  title: string;
}

interface ReleaseNavProps {
  locale: string;
  /** The chronologically older note (rendered on the left). */
  previous?: Neighbor | null;
  /** The chronologically newer note (rendered on the right). */
  next?: Neighbor | null;
  previousLabel: string;
  nextLabel: string;
}

/**
 * Previous/next release links at the foot of a /releases/[slug] page (OJD-1394). A changelog reads
 * chronologically, so this replaces the blog's "related posts" grid: left = older, right = newer.
 */
export function ReleaseNav({ locale, previous, next, previousLabel, nextLabel }: ReleaseNavProps) {
  if (!previous && !next) return null;

  return (
    <nav className="mt-14 grid gap-4 border-t border-border pt-8 sm:grid-cols-2">
      {previous ? (
        <Link
          href={`/${locale}/releases/${previous.slug}`}
          className="group flex flex-col gap-1.5 rounded-xl border border-border bg-muted/30 p-4 transition-colors hover:border-primary/40"
        >
          <span className="inline-flex items-center gap-1.5 font-mono text-[11px] tracking-wider text-muted-foreground uppercase">
            <ArrowLeft className="size-3.5" />
            {previousLabel}
          </span>
          <span className="font-medium text-foreground transition-colors group-hover:text-primary">
            {previous.title}
          </span>
        </Link>
      ) : (
        <span className="hidden sm:block" />
      )}

      {next && (
        <Link
          href={`/${locale}/releases/${next.slug}`}
          className="group flex flex-col gap-1.5 rounded-xl border border-border bg-muted/30 p-4 text-right transition-colors hover:border-primary/40 sm:col-start-2"
        >
          <span className="inline-flex items-center justify-end gap-1.5 font-mono text-[11px] tracking-wider text-muted-foreground uppercase">
            {nextLabel}
            <ArrowRight className="size-3.5" />
          </span>
          <span className="font-medium text-foreground transition-colors group-hover:text-primary">
            {next.title}
          </span>
        </Link>
      )}
    </nav>
  );
}
