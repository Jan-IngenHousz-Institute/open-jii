import type { ReactNode } from "react";

import { SidebarEdgePeek, SidebarInset, SidebarProvider } from "@repo/ui/components/sidebar";

import type { getSession } from "../modules/identity/presentation/auth.functions.ts";
import { AnalyticsIdentity } from "./analytics-consent.tsx";
import Header from "./Header.tsx";
import { CommandPalette } from "./navigation/command-palette.tsx";
import { NavigationSidebar } from "./navigation/navigation-sidebar.tsx";
import { ShortcutShell } from "./shortcuts.tsx";
export function AuthenticatedLayout({
  session,
  telemetry,
  seedsEnabled = false,
  equipmentEnabled = true,
  proposalsEnabled = false,
  children,
}: {
  session: NonNullable<Awaited<ReturnType<typeof getSession>>>;
  telemetry: { enabled: boolean; message: string | null };
  seedsEnabled?: boolean;
  equipmentEnabled?: boolean;
  proposalsEnabled?: boolean;
  children: ReactNode;
}) {
  return (
    <SidebarProvider defaultWidth={232}>
      <a
        href="#equipment-content"
        className="sr-only fixed top-2 left-2 z-[60] rounded bg-background p-3 text-foreground focus:not-sr-only"
      >
        Skip to content
      </a>
      <AnalyticsIdentity userId={session.user.id} />
      <NavigationSidebar
        user={session.user}
        seedsEnabled={seedsEnabled}
        equipmentEnabled={equipmentEnabled}
        proposalsEnabled={proposalsEnabled}
      />
      <SidebarEdgePeek />
      <SidebarInset>
        <Header equipmentEnabled={equipmentEnabled} proposalsEnabled={proposalsEnabled} />
        {equipmentEnabled && !telemetry.enabled && (
          <output className="block border-b bg-muted/30 px-4 py-3 text-sm text-muted-foreground sm:px-6">
            {telemetry.message} Measurements and discoveries are not being updated.
          </output>
        )}
        {equipmentEnabled ? (
          <ShortcutShell>
            <div
              id="equipment-content"
              data-dialog-fallback
              tabIndex={-1}
              className="flex min-w-0 flex-1 flex-col"
            >
              {children}
            </div>
            <CommandPalette userId={session.user.id} role={session.user.role} />
          </ShortcutShell>
        ) : (
          <div
            id="equipment-content"
            data-dialog-fallback
            tabIndex={-1}
            className="flex min-w-0 flex-1 flex-col"
          >
            {children}
          </div>
        )}
      </SidebarInset>
    </SidebarProvider>
  );
}
