import { ActionLayout } from "@/components/public-action";
import type { ReactNode } from "react";

/**
 * Deliberately outside `(info)` and `(auth)`: the CMS footer is one more thing to
 * fail on a phone that has just scanned a QR, and this page is not a sign-in step.
 */
export default async function JoinLayout({
  children,
  params,
}: {
  children: ReactNode;
  params: Promise<{ locale: string }>;
}) {
  const { locale } = await params;
  return ActionLayout({ locale, children });
}
