import "./lib/zod-config.ts";
import { StrictMode, startTransition } from "react";
import { hydrateRoot } from "react-dom/client";

// A dynamic boundary keeps schema chunks from evaluating before Zod's config,
// even when the production bundler moves shared schemas into other chunks.
void import("@tanstack/react-start/client").then(({ StartClient }) => {
  startTransition(() => {
    hydrateRoot(
      document,
      <StrictMode>
        <StartClient />
      </StrictMode>,
    );
  });
});
