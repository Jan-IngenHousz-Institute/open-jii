"use client";

import { DepartureLink } from "@/components/navigation/list-departure/departure-link";
import { Globe } from "lucide-react";
import { usePathname } from "next/navigation";
import { isAuthFlowPath, localizedAuthHref } from "~/lib/auth-locale";
import { useFeatureFlagEnabled } from "~/providers/posthog-context";

import { FEATURE_FLAGS } from "@repo/analytics";
import { Button } from "@repo/ui/components/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@repo/ui/components/dropdown-menu";

const allLocales = [
  { code: "en-US" as const, name: "English", flag: "🇺🇸" },
  { code: "de-DE" as const, name: "Deutsch", flag: "🇩🇪" },
  // { code: "nl-NL" as const, name: "Nederlands", flag: "🇳🇱" },
];

interface LanguageSwitcherProps {
  locale: string;
  variant?: "default" | "header";
}

export function LanguageSwitcher({ locale, variant = "default" }: LanguageSwitcherProps) {
  const pathname = usePathname();
  const isMultiLanguageEnabled = useFeatureFlagEnabled(FEATURE_FLAGS.MULTI_LANGUAGE);
  // If feature flag is disabled, only show English
  const locales = isMultiLanguageEnabled
    ? allLocales
    : allLocales.filter((l) => l.code === "en-US");

  // Hide the language switcher if only one language is available
  if (locales.length <= 1) {
    return null;
  }

  // Generate language switch URL
  const getLanguageSwitchUrl = (newLocale: string) => {
    // Remove current locale from pathname if present
    const pathWithoutLocale = pathname.replace(`/${locale}`, "") || "/";

    // Construct new path with new locale
    return `/${newLocale}${pathWithoutLocale}`;
  };

  const buttonClassName =
    variant === "header" ? "text-foreground hover:bg-accent hover:text-accent-foreground" : "";

  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button
          variant="ghost"
          size={variant === "header" ? "icon" : "sm"}
          aria-label="Switch language"
          className={buttonClassName}
        >
          <Globe className={variant === "header" ? "h-5 w-5" : "h-4 w-4"} />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        {locales.map((loc) =>
          isAuthFlowPath(pathname) ? (
            <DropdownMenuItem
              key={loc.code}
              className={`w-full cursor-pointer ${loc.code === locale ? "bg-accent" : ""}`}
              onSelect={() =>
                window.location.assign(localizedAuthHref(new URL(window.location.href), loc.code))
              }
            >
              <span className="mr-2">{loc.flag}</span>
              {loc.name}
            </DropdownMenuItem>
          ) : (
            <DropdownMenuItem key={loc.code} asChild>
              <DepartureLink
                href={getLanguageSwitchUrl(loc.code)}
                className={`w-full cursor-pointer ${loc.code === locale ? "bg-accent" : ""}`}
              >
                <span className="mr-2">{loc.flag}</span>
                {loc.name}
              </DepartureLink>
            </DropdownMenuItem>
          ),
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
