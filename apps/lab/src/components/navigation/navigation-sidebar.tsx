import { formatForDisplay } from "@tanstack/react-hotkeys";
import { Link, useLocation } from "@tanstack/react-router";
import {
  ChevronRight,
  ExternalLink,
  FlaskConical,
  MapPin,
  Search,
  Settings,
  Sprout,
} from "lucide-react";
import { useEffect, useState } from "react";

import { Button } from "@repo/ui/components/button";
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from "@repo/ui/components/collapsible";
import {
  Sidebar,
  SidebarContent,
  SidebarFooter,
  SidebarGroup,
  SidebarGroupContent,
  SidebarGroupLabel,
  SidebarHeader,
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
  SidebarMenuSub,
  SidebarMenuSubButton,
  SidebarMenuSubItem,
  SidebarRail,
  useSidebar,
} from "@repo/ui/components/sidebar";
import { ThemeToggle } from "@repo/ui/components/theme";

import { appRevision, appVersion } from "../../lib/build-info.ts";
import { legalLinks } from "../../lib/legal.ts";
import { CookieSettingsButton } from "../analytics-consent.tsx";
import { OpenJiiLogo } from "../openjii-logo.tsx";
import { COMMAND_PALETTE_OPEN_EVENT } from "./command-events.ts";
import { NavUser } from "./nav-user.tsx";
import type { ShellUser } from "./nav-user.tsx";
import { navigationForRole, notificationsSettingsNavigation } from "./navigation-config.ts";

export function NavigationSidebar({
  user,
  seedsEnabled = false,
  equipmentEnabled = true,
  proposalsEnabled = false,
}: {
  user: ShellUser;
  seedsEnabled?: boolean;
  equipmentEnabled?: boolean;
  proposalsEnabled?: boolean;
}) {
  const { pathname, hash, href } = useLocation();
  const { isMobile, setOpenMobile } = useSidebar();
  const navigation = navigationForRole(user.role);
  const [searchHint, setSearchHint] = useState("⌘ K");
  // oxlint-disable-next-line react/set-state-in-effect -- Keep the SSR hint stable until mount. Test platform key labels during hydration before changing it.
  useEffect(() => setSearchHint(formatForDisplay("Mod+K")), []);
  useEffect(() => {
    if (isMobile) setOpenMobile(false);
  }, [isMobile, href, setOpenMobile]);
  const closeMobile = () => {
    if (isMobile) setOpenMobile(false);
  };
  return (
    <Sidebar variant="inset" collapsible="offcanvas" data-app-chrome>
      <SidebarHeader className="gap-3 px-4 pt-0 pb-2">
        <Link
          to={equipmentEnabled ? "/dashboard" : proposalsEnabled ? "/proposals" : "/seeds"}
          onClick={closeMobile}
          aria-label="openJII Lab overview"
          className="flex min-w-0 flex-col items-start gap-0 px-2 py-2"
        >
          <OpenJiiLogo />
          <span className="text-xs font-medium text-sidebar-foreground/70">Lab</span>
        </Link>
        {equipmentEnabled && (
          <Button
            type="button"
            variant="ghost"
            onClick={() => {
              closeMobile();
              window.dispatchEvent(new Event(COMMAND_PALETTE_OPEN_EVENT));
            }}
            className="w-full justify-start gap-2 rounded-lg border border-sidebar-border bg-sidebar-accent/60 p-2 text-left font-normal text-sidebar-foreground/70 hover:bg-sidebar-accent hover:text-sidebar-accent-foreground focus-visible:ring-sidebar-ring"
          >
            <Search className="size-4 shrink-0" />
            <span className="flex-1 truncate">Search equipment</span>
            <span aria-hidden="true" className="font-mono text-[11px]">
              {searchHint}
            </span>
          </Button>
        )}
      </SidebarHeader>
      <SidebarContent className="p-4 pt-2">
        <nav aria-label="Main navigation">
          {(equipmentEnabled || proposalsEnabled) && (
            <SidebarGroup className="p-0">
              <SidebarGroupLabel>Equipment</SidebarGroupLabel>
              <SidebarGroupContent>
                <SidebarMenu>
                  {navigation.main
                    .filter(({ link }) => equipmentEnabled || link.to === "/proposals")
                    .map(({ title, icon: Icon, link }) => {
                      const active = pathname === link.to || pathname.startsWith(`${link.to}/`);
                      return (
                        <SidebarMenuItem key={title}>
                          <SidebarMenuButton asChild isActive={active} tooltip={title}>
                            <Link
                              {...link}
                              aria-current={active ? "page" : undefined}
                              onClick={closeMobile}
                            >
                              <Icon />
                              <span>{title}</span>
                            </Link>
                          </SidebarMenuButton>
                        </SidebarMenuItem>
                      );
                    })}
                  {equipmentEnabled && navigation.admin.length > 0 && (
                    <Collapsible
                      asChild
                      defaultOpen={pathname.startsWith("/admin/")}
                      className="group/collapsible"
                    >
                      <SidebarMenuItem>
                        <CollapsibleTrigger asChild>
                          <SidebarMenuButton tooltip="Administration">
                            <Settings />
                            <span>Administration</span>
                            <ChevronRight className="ml-auto transition-transform duration-200 group-data-[state=open]/collapsible:rotate-90" />
                          </SidebarMenuButton>
                        </CollapsibleTrigger>
                        <CollapsibleContent>
                          <SidebarMenuSub>
                            {navigation.admin.map(({ title, icon: Icon, link }) => {
                              const active =
                                pathname === link.to &&
                                (!("hash" in link) ||
                                  hash === link.hash ||
                                  (!hash && link.hash === "people"));
                              return (
                                <SidebarMenuSubItem key={title}>
                                  <SidebarMenuSubButton asChild isActive={active}>
                                    <Link
                                      {...link}
                                      aria-current={active ? "page" : undefined}
                                      onClick={closeMobile}
                                    >
                                      <Icon />
                                      <span>{title}</span>
                                    </Link>
                                  </SidebarMenuSubButton>
                                </SidebarMenuSubItem>
                              );
                            })}
                            <SidebarMenuSubItem>
                              <SidebarMenuButton
                                disabled
                                title="Notification settings will be available here."
                              >
                                <notificationsSettingsNavigation.icon />
                                <span>{notificationsSettingsNavigation.title}</span>
                              </SidebarMenuButton>
                            </SidebarMenuSubItem>
                          </SidebarMenuSub>
                        </CollapsibleContent>
                      </SidebarMenuItem>
                    </Collapsible>
                  )}
                </SidebarMenu>
              </SidebarGroupContent>
            </SidebarGroup>
          )}
          {seedsEnabled && (
            <SidebarGroup className="mt-4 p-0">
              <SidebarGroupLabel>Seeds</SidebarGroupLabel>
              <SidebarGroupContent>
                <SidebarMenu>
                  <SidebarMenuItem>
                    <SidebarMenuButton
                      asChild
                      isActive={
                        (pathname === "/seeds" || pathname.startsWith("/seeds/")) &&
                        !pathname.startsWith("/seeds/trials") &&
                        !pathname.startsWith("/seeds/settings/") &&
                        !pathname.startsWith("/seeds/storage")
                      }
                    >
                      <Link to="/seeds" onClick={closeMobile}>
                        <Sprout />
                        <span>Collection</span>
                      </Link>
                    </SidebarMenuButton>
                  </SidebarMenuItem>
                  <SidebarMenuItem>
                    <SidebarMenuButton
                      asChild
                      isActive={
                        pathname === "/seeds/trials" || pathname.startsWith("/seeds/trials/")
                      }
                    >
                      <Link to="/seeds/trials" onClick={closeMobile}>
                        <FlaskConical />
                        <span>Trials</span>
                      </Link>
                    </SidebarMenuButton>
                  </SidebarMenuItem>
                  <SidebarMenuItem>
                    <SidebarMenuButton asChild isActive={pathname.startsWith("/seeds/storage")}>
                      <Link to="/seeds/storage" onClick={closeMobile}>
                        <MapPin />
                        <span>Storage</span>
                      </Link>
                    </SidebarMenuButton>
                  </SidebarMenuItem>
                  <SidebarMenuItem>
                    <SidebarMenuButton
                      asChild
                      isActive={pathname === "/seeds/settings/observation-types"}
                    >
                      <Link to="/seeds/settings/observation-types" onClick={closeMobile}>
                        <Settings />
                        <span>Observation types</span>
                      </Link>
                    </SidebarMenuButton>
                  </SidebarMenuItem>
                </SidebarMenu>
              </SidebarGroupContent>
            </SidebarGroup>
          )}
        </nav>
        <SidebarGroup className="mt-auto p-0">
          <SidebarGroupContent>
            <SidebarMenu>
              {navigation.utility
                .filter(({ link }) => equipmentEnabled || link.to === "/account")
                .map(({ title, icon: Icon, link }) => (
                  <SidebarMenuItem key={title}>
                    <SidebarMenuButton asChild isActive={pathname === link.to}>
                      <Link {...link} onClick={closeMobile}>
                        <Icon />
                        <span>{title}</span>
                      </Link>
                    </SidebarMenuButton>
                  </SidebarMenuItem>
                ))}
              <SidebarMenuItem>
                <SidebarMenuButton asChild>
                  <a
                    href="https://openjii.org/platform"
                    target="_blank"
                    rel="noopener noreferrer"
                    onClick={closeMobile}
                  >
                    <ExternalLink />
                    <span>openJII</span>
                  </a>
                </SidebarMenuButton>
              </SidebarMenuItem>
            </SidebarMenu>
          </SidebarGroupContent>
        </SidebarGroup>
      </SidebarContent>
      <SidebarFooter className="border-t p-4 pt-2">
        <nav
          aria-label="Sidebar legal links"
          className="flex flex-wrap gap-x-3 gap-y-2 px-2 py-2 text-xs text-sidebar-foreground/70"
        >
          {legalLinks.map(({ to, label }) => (
            <Link
              key={to}
              to={to}
              onClick={closeMobile}
              className="rounded-sm underline-offset-4 hover:text-sidebar-foreground hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sidebar-ring"
            >
              {label}
            </Link>
          ))}
        </nav>
        <div className="flex min-w-0 items-center gap-1">
          <div className="min-w-0 flex-1">
            <NavUser user={user} />
            <CookieSettingsButton className="px-2 py-1 text-left text-xs text-sidebar-foreground/70 underline underline-offset-4" />
          </div>
          <ThemeToggle className="shrink-0 text-sidebar-foreground/70 hover:text-sidebar-foreground" />
        </div>
        <span className="px-2 text-xs text-sidebar-foreground/70" title={appRevision}>
          {appVersion}
        </span>
      </SidebarFooter>
      <SidebarRail resizable />
    </Sidebar>
  );
}
