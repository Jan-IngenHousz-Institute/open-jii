"use client";

import { LanguageSwitcher } from "@/components/language-switcher";
import { useSearchParams } from "next/navigation";

/** Keeps the query, which holds where the visitor goes after signing in. */
export function AuthLanguageSwitcher({ locale }: { locale: string }) {
  return <LanguageSwitcher locale={locale} query={useSearchParams().toString()} />;
}
