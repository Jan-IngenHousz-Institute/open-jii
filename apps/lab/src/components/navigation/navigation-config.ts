import { linkOptions } from "@tanstack/react-router";
import {
  ArrowLeftRight,
  Bell,
  BookOpen,
  Boxes,
  ClipboardList,
  Compass,
  FileDown,
  FolderKanban,
  LayoutDashboard,
  MapPin,
  RefreshCw,
  ScanLine,
  Tags,
  Upload,
  UserRound,
  Users,
} from "lucide-react";

import { assetFilters } from "../../modules/equipment/core/models/workflow.ts";

// Like openJII's navigation-config, links and their section labels live together.
const mainNavigation = [
  {
    title: "Overview",
    icon: LayoutDashboard,
    link: linkOptions({ to: "/dashboard" }),
  },
  {
    title: "Proposals",
    icon: ClipboardList,
    link: linkOptions({ to: "/proposals" }),
  },
  {
    title: "Assets",
    icon: Boxes,
    link: linkOptions({ to: "/assets", search: assetFilters.parse({}) }),
  },
  {
    title: "Allocations",
    icon: ArrowLeftRight,
    link: linkOptions({
      to: "/allocations",
      search: { group: "holder", q: "" },
    }),
  },
  {
    title: "Locations",
    icon: MapPin,
    link: linkOptions({ to: "/locations", search: { q: "" } }),
  },
  {
    title: "Requests",
    icon: ClipboardList,
    link: linkOptions({
      to: "/requests",
      search: { tab: "all", view: "board", q: "" },
    }),
  },
  { title: "Scan", icon: ScanLine, link: linkOptions({ to: "/scan" }) },
  {
    title: "Discoveries",
    icon: Compass,
    link: linkOptions({ to: "/unregistered" }),
  },
];

const adminNavigation = [
  {
    title: "Loan-day export",
    icon: FileDown,
    link: linkOptions({ to: "/admin/loan-days" }),
  },
  {
    title: "Privacy requests",
    icon: Users,
    link: linkOptions({ to: "/admin/privacy" }),
  },
  { title: "Types", icon: Tags, link: linkOptions({ to: "/admin/types" }) },
  {
    title: "Kit rules",
    icon: Boxes,
    link: linkOptions({ to: "/admin/kit-rules" }),
  },
  {
    title: "People",
    icon: UserRound,
    link: linkOptions({ to: "/admin/reference", hash: "people" }),
  },
  {
    title: "Projects",
    icon: FolderKanban,
    link: linkOptions({ to: "/admin/reference", hash: "projects" }),
  },
  {
    title: "Users",
    icon: Users,
    link: linkOptions({
      to: "/admin/users",
      search: { offset: 0, search: "" },
    }),
  },
  { title: "Sync", icon: RefreshCw, link: linkOptions({ to: "/admin/sync" }) },
  {
    title: "Imports",
    icon: Upload,
    link: linkOptions({ to: "/admin/import" }),
  },
];

const utilityNavigation = [
  {
    title: "Your account",
    icon: UserRound,
    link: linkOptions({ to: "/account" }),
  },
  {
    title: "Documentation",
    icon: BookOpen,
    link: linkOptions({ to: "/docs" }),
  },
];

// N1 owns the route. Replace this disabled slot with a typed link when it lands.
export const notificationsSettingsNavigation = {
  title: "Notifications",
  icon: Bell,
  pending: true,
};

export function navigationForRole(role?: string | null) {
  return {
    main: mainNavigation,
    utility: utilityNavigation,
    admin: role?.split(",").includes("admin") ? adminNavigation : [],
  };
}

export function sectionForPath(pathname: string) {
  if (pathname === "/seeds" || pathname.startsWith("/seeds/")) return "Seeds";
  if (pathname === "/admin/reference") return "People and projects";
  if (pathname === "/admin/notifications") return "Notifications";
  if (pathname === "/docs") return "Documentation";
  if (pathname === "/labels") return "Labels";
  return [...mainNavigation, ...adminNavigation].find(
    ({ link }) => pathname === link.to || pathname.startsWith(`${link.to}/`),
  )?.title;
}

export function pageTitle(pathname: string) {
  const section = sectionForPath(pathname);
  return section ? `${section} | openJII Lab` : "openJII Lab";
}
