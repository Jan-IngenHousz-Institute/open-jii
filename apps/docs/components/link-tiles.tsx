import Link from "next/link";

interface LinkTile {
  href: string;
  title: string;
  description: string;
  linkText?: string;
}

/** A row of equal tiles. Each whole tile is one link. */
export function LinkTiles({ tiles }: { tiles: LinkTile[] }) {
  return (
    <ul
      className={
        tiles.length === 2 ? "grid w-full gap-6 sm:grid-cols-2" : "grid w-full gap-6 sm:grid-cols-3"
      }
    >
      {tiles.map(({ href, title, description, linkText }) => (
        <li key={href}>
          <Link
            href={href}
            className="border-fd-border bg-fd-card hover:border-fd-primary group flex h-full flex-col rounded-lg border p-6 text-left transition-colors"
          >
            <span className="text-fd-card-foreground text-xl font-bold leading-tight tracking-tight">
              {title}
            </span>
            <span className="text-fd-muted-foreground mt-2 flex-1">{description}</span>
            {linkText && (
              <span className="text-fd-primary mt-4 underline underline-offset-[0.2em] group-hover:decoration-2">
                {linkText}
              </span>
            )}
          </Link>
        </li>
      ))}
    </ul>
  );
}
