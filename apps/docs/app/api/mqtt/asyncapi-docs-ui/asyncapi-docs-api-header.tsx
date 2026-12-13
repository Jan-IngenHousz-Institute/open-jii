import type { AsyncApiSpec } from "./asyncapi-docs-types";

interface AsyncApiDocsApiHeaderProps {
  info: AsyncApiSpec["info"];
  servers?: AsyncApiSpec["servers"];
}

export default function AsyncApiDocsApiHeader({ info, servers }: AsyncApiDocsApiHeaderProps) {
  const protocol =
    servers && Object.keys(servers).length > 0
      ? Object.values(servers)[0]?.protocol.toUpperCase()
      : undefined;

  return (
    <>
      <h1 className="mb-4 text-3xl font-bold">{info.title}</h1>

      <div className="mb-4 flex flex-wrap gap-2">
        <span className="rounded bg-fd-primary/10 px-2 py-1 text-sm font-medium text-fd-primary">
          v{info.version}
        </span>
        {protocol && (
          <span className="rounded bg-fd-accent px-2 py-1 text-sm font-medium text-fd-accent-foreground">
            {protocol}
          </span>
        )}
      </div>

      <div className="mb-8 rounded-lg border border-fd-border bg-fd-card p-4 text-fd-muted-foreground">
        <strong className="text-fd-foreground">API Information:</strong> {info.description}
      </div>
    </>
  );
}
