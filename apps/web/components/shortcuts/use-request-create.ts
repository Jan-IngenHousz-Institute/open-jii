"use client";

import { useDepartureRouter } from "@/components/navigation/list-departure/list-departure";
import { usePathname } from "next/navigation";
import { useCallback } from "react";

import { requestCreate } from "./create-request";
import type { CreateSection } from "./create-request";

export function useRequestCreate(locale: string): (section: CreateSection) => void {
  const router = useDepartureRouter();
  const pathname = usePathname();
  return useCallback(
    (section: CreateSection) =>
      requestCreate(section, { locale, pathname, navigate: router.pushThen }),
    [locale, pathname, router],
  );
}
