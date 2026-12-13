import type { AsyncApiSpec } from "./asyncapi-docs-types";

interface AsyncApiDocsSecurityProps {
  securitySchemes?: NonNullable<AsyncApiSpec["components"]>["securitySchemes"];
}

export default function AsyncApiDocsSecurity({ securitySchemes }: AsyncApiDocsSecurityProps) {
  if (!securitySchemes) return null;

  return (
    <section className="my-8">
      <h2 id="security" className="mb-4 text-2xl font-semibold">
        Security
      </h2>
      {Object.entries(securitySchemes).map(([name, scheme]) => (
        <div
          key={name}
          className="mb-4 rounded-lg border border-fd-border bg-fd-card px-4 py-3 text-sm"
        >
          <h3 id={name} className="mb-2 text-lg font-medium">
            {name}
          </h3>
          <p>
            <strong>Type:</strong> {scheme.type}
          </p>
          {scheme.in && (
            <p>
              <strong>Location:</strong> {scheme.in}
            </p>
          )}
          {scheme.description && (
            <p className="mt-1 text-fd-muted-foreground">{scheme.description}</p>
          )}
        </div>
      ))}
    </section>
  );
}
