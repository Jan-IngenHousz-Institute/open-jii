"use client";

import { codeThemes } from "@/lib/code-themes";
import { createOpenAPIPage } from "fumadocs-openapi/ui";

// Playground disabled: API CORS does not allow a docs origin (apps/backend/src/main.ts).
export const OpenAPIPage = createOpenAPIPage({
  shikiOptions: { themes: codeThemes },
  playground: { enabled: false },
});
