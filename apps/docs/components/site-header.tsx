"use client";

import { usePathname } from "next/navigation";

import { PublicHeader } from "@repo/ui/components/public-site/public-header";
import { PublicThemeToggle } from "@repo/ui/components/public-site/public-theme-toggle";

interface SiteHeaderProps {
  home: string;
  links: { id: string; label: string; href: string }[];
  logIn: string;
}

/** The header of the public website, with "Docs" marked. */
export function SiteHeader({ home, links, logIn }: SiteHeaderProps) {
  const isDocsHome = usePathname() === "/";

  return (
    <PublicHeader
      home={{
        href: home,
        label: "openJII home",
        logo: "/img/openjii-logo-horizontal-yellow-transparent.png",
      }}
      links={links.map((link) =>
        link.id === "docs" ? { ...link, current: isDocsHome ? "page" : "true" } : link,
      )}
      action={{ href: logIn, label: "Sign up for free" }}
      logIn={{ href: logIn, label: "Log in" }}
      themeToggle={(className) => (
        <PublicThemeToggle
          className={className}
          labels={{ switchToLight: "Switch to light mode", switchToDark: "Switch to dark mode" }}
        />
      )}
      labels={{ main: "Main", menu: "Menu", close: "Close" }}
      covers=".docs-page, .public-site > footer"
    />
  );
}
