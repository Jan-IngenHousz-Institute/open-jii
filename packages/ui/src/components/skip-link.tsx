export function SkipLink({
  targetId,
  label = "Skip to content",
}: {
  targetId: string;
  label?: string;
}) {
  return (
    <a
      href={`#${targetId}`}
      className="sr-only top-2 left-2 z-[60] rounded bg-background text-foreground focus:not-sr-only focus:fixed focus:p-3"
    >
      {label}
    </a>
  );
}
