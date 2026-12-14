import { openapi } from "@/lib/openapi";
import type { OperationItem } from "fumadocs-openapi/ui";
import type { Metadata } from "next";

import { OpenAPIPage } from "./openapi-page";

export const metadata: Metadata = {
  title: "REST API Reference",
  description: "openJII REST API reference, generated from the platform contract.",
};

const METHODS: OperationItem["method"][] = [
  "get",
  "post",
  "put",
  "patch",
  "delete",
  "head",
  "options",
];

export default async function RestApiPage() {
  const schemas = await openapi.getSchemas();
  const { bundled } = Object.values(schemas)[0];

  if (!bundled.paths) {
    return <p className="p-8">No REST operations found in the OpenAPI document.</p>;
  }

  const operations: OperationItem[] = [];
  for (const [path, item] of Object.entries(bundled.paths)) {
    if (!item) continue;
    for (const method of METHODS) {
      if (item[method]) operations.push({ path, method });
    }
  }

  return (
    <div className="mx-auto w-full max-w-4xl px-4 py-8">
      <section className="border-fd-border bg-fd-card mb-8 rounded-lg border p-6">
        <h1 id="authenticate-with-an-api-key" className="text-2xl font-semibold">
          Authenticate with an API key
        </h1>
        <p className="text-fd-muted-foreground mt-3">
          Endpoints that require a signed-in user also accept a personal API key. Create one under
          <strong className="text-fd-foreground"> Account → API keys</strong>, then send it in the
          <code className="text-fd-foreground mx-1">x-api-key</code> header. The key is shown only
          once when it is created.
        </p>
        <pre className="bg-fd-secondary mt-4 overflow-x-auto rounded-md p-4 text-sm">
          <code>
            {'curl -H "x-api-key: jii_..." "https://<backend-host>/api/v1/search?view=experiment"'}
          </code>
        </pre>
        <ul className="text-fd-muted-foreground mt-4 list-disc space-y-2 pl-5 text-sm">
          <li>Keys act as the user who created them and have that user&apos;s permissions.</li>
          <li>Missing or revoked keys return 401; malformed keys return 403.</li>
          <li>
            Each key allows 100 requests and counts from zero again only after a full minute without
            an allowed request; a refused request returns 429 with Retry-After in seconds.
          </li>
          <li>Keys may expire and can be revoked immediately from the API keys tab.</li>
          <li>Keys are stored hashed; treat them like passwords and rotate leaked keys.</li>
        </ul>
        <h2 className="mt-6 text-lg font-semibold">Migrate list requests to search</h2>
        <p className="text-fd-muted-foreground mt-2">
          Use <code>GET /api/v1/search</code> with <code>view</code> set to <code>experiment</code>,{" "}
          <code>protocol</code>, <code>macro</code>, <code>workbook</code>,{" "}
          <code>organization</code> or <code>device</code>. Rename <code>search</code> to{" "}
          <code>query</code> or omit it to browse. Read the original list or page from{" "}
          <code>data</code>.
        </p>
        <p className="text-fd-muted-foreground mt-2">
          Replace <code>filter=member</code> for experiments and <code>filter=my</code> for
          protocols, macros and workbooks with <code>scope=related</code>. If you already set{" "}
          <code>scope</code>, keep its value and remove <code>filter</code>. Keep all other filters,
          sorting and pagination.
        </p>
        <p className="text-fd-muted-foreground mt-2">
          Only collection GETs change. Creation, detail and nested routes keep their URLs.
        </p>
      </section>
      <OpenAPIPage payload={{ bundled }} operations={operations} showTitle showDescription />
    </div>
  );
}
