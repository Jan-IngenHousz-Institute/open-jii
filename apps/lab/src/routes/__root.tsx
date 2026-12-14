import { TanStackDevtools } from "@tanstack/react-devtools";
import type { QueryClient } from "@tanstack/react-query";
import {
  createRootRouteWithContext,
  HeadContent,
  ScriptOnce,
  Scripts,
  useRouter,
} from "@tanstack/react-router";
import { TanStackRouterDevtoolsPanel } from "@tanstack/react-router-devtools";

import { ThemeProvider } from "@repo/ui/components/theme";

import { AnalyticsProvider } from "../components/analytics-consent.tsx";
import { pageTitle } from "../components/navigation/navigation-config.ts";
import { PageNotFound } from "../components/page-state.tsx";
import TanStackQueryDevtools from "../integrations/tanstack-query/devtools.tsx";
import { getSearchIndexing } from "../lib/search-indexing.functions.ts";
import { robotsMeta } from "../lib/search-indexing.ts";
import { getAnalyticsConfiguration } from "../modules/analytics/presentation/analytics.functions.ts";
import appCss from "../styles.css?url";

interface MyRouterContext {
  queryClient: QueryClient;
}

// Preserve the previous app's system preference under next-themes' storage contract.
const THEME_MIGRATION_SCRIPT = `(function(){try{if(localStorage.getItem('theme')==='auto')localStorage.setItem('theme','system')}catch(e){}})();`;

export const Route = createRootRouteWithContext<MyRouterContext>()({
  loader: async () => {
    const [analytics, allowSearchIndexing] = await Promise.all([
      getAnalyticsConfiguration(),
      getSearchIndexing(),
    ]);
    return { ...analytics, allowSearchIndexing };
  },
  head: ({ matches, loaderData }) => ({
    meta: [
      ...robotsMeta(loaderData?.allowSearchIndexing ?? false),
      {
        charSet: "utf-8",
      },
      {
        name: "viewport",
        content: "width=device-width, initial-scale=1",
      },
      {
        title: pageTitle(matches.at(-1)?.pathname ?? "/"),
      },
      { name: "application-name", content: "openJII Lab" },
      {
        name: "description",
        content: "Manage equipment and seed collections with openJII Lab.",
      },
    ],
    links: [
      {
        rel: "stylesheet",
        href: appCss,
      },
    ],
  }),
  shellComponent: RootDocument,
  notFoundComponent: PageNotFound,
});

function RootDocument({ children }: { children: React.ReactNode }) {
  const nonce = useRouter().options.ssr?.nonce;
  const analytics = Route.useLoaderData();
  return (
    <html lang="en" suppressHydrationWarning>
      <head>
        <ScriptOnce>{THEME_MIGRATION_SCRIPT}</ScriptOnce>
        <HeadContent />
      </head>
      <body className="ph-mask flex min-h-screen flex-col">
        <ThemeProvider
          nonce={nonce}
          attribute="class"
          defaultTheme="system"
          enableSystem
          disableTransitionOnChange
        >
          <AnalyticsProvider
            environment={analytics?.environment}
            projectKey={analytics?.posthogKey ?? ""}
          >
            {children}
          </AnalyticsProvider>
        </ThemeProvider>
        <TanStackDevtools
          config={{
            position: "bottom-right",
          }}
          plugins={[
            {
              name: "Tanstack Router",
              render: <TanStackRouterDevtoolsPanel />,
            },
            TanStackQueryDevtools,
          ]}
        />
        <Scripts />
      </body>
    </html>
  );
}
