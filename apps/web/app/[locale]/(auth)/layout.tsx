import type { Metadata } from "next";
import type { ReactNode } from "react";
import { PublicAuthMemory } from "~/components/auth/public-auth-steps";

export const metadata: Metadata = {
  robots: { index: false, follow: false },
};

export default function AuthLayout({ children }: { children: ReactNode }) {
  return <PublicAuthMemory>{children}</PublicAuthMemory>;
}
