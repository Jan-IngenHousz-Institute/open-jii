import { Link, useLocation } from "@tanstack/react-router";

import {
  Breadcrumb,
  BreadcrumbItem,
  BreadcrumbLink,
  BreadcrumbList,
  BreadcrumbPage,
  BreadcrumbSeparator,
} from "@repo/ui/components/breadcrumb";
import { Separator } from "@repo/ui/components/separator";
import { SidebarTrigger } from "@repo/ui/components/sidebar";

import { assetFilters } from "../modules/equipment/core/models/workflow.ts";
import { sectionForPath } from "./navigation/navigation-config.ts";

export default function Header({
  equipmentEnabled = true,
  proposalsEnabled = false,
}: {
  equipmentEnabled?: boolean;
  proposalsEnabled?: boolean;
}) {
  const { pathname } = useLocation();
  const section = sectionForPath(pathname) ?? "Equipment";
  const assetTag = pathname.startsWith("/assets/")
    ? decodeURIComponent(pathname.slice("/assets/".length))
    : null;
  return (
    <header
      data-app-chrome
      className="sticky z-40 flex h-12 w-full shrink-0 items-center gap-2 border-b bg-background px-4 before:absolute before:inset-x-0 before:-top-2 before:h-2 before:bg-background before:content-['']"
      style={{ top: "var(--sidebar-inset-offset, 0px)" }}
    >
      <SidebarTrigger className="-ml-1" />
      <Separator orientation="vertical" className="h-4" />
      <Breadcrumb className="min-w-0">
        <BreadcrumbList className="flex-nowrap text-sm font-medium">
          <BreadcrumbItem className="hidden sm:block">
            <BreadcrumbLink asChild>
              <Link
                to={equipmentEnabled ? "/dashboard" : proposalsEnabled ? "/proposals" : "/seeds"}
              >
                openJII Lab
              </Link>
            </BreadcrumbLink>
          </BreadcrumbItem>
          <BreadcrumbSeparator className="hidden sm:block" />
          <BreadcrumbItem className="min-w-0">
            {assetTag ? (
              <BreadcrumbLink asChild>
                <Link to="/assets" search={assetFilters.parse({})} className="truncate">
                  {section}
                </Link>
              </BreadcrumbLink>
            ) : (
              <BreadcrumbPage role={undefined} aria-disabled={undefined} className="truncate">
                {section}
              </BreadcrumbPage>
            )}
          </BreadcrumbItem>
          {assetTag && (
            <>
              <BreadcrumbSeparator />
              <BreadcrumbItem className="min-w-0">
                <BreadcrumbPage role={undefined} aria-disabled={undefined} className="truncate">
                  {assetTag}
                </BreadcrumbPage>
              </BreadcrumbItem>
            </>
          )}
        </BreadcrumbList>
      </Breadcrumb>
    </header>
  );
}
