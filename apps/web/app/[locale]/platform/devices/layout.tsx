"use client";

import { DevicesRegisterProvider } from "@/components/iot-devices/devices-register-context";
import { PageContainer } from "@/components/page-container";
import { useLocale } from "@/hooks/useLocale";
import { usePathname } from "next/navigation";

export default function DevicesLayout({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  const locale = useLocale();
  // Flash a unit registers its unit in place, since leaving the page would drop the unit's port.
  const isFlashPage = pathname === `/${locale}/platform/devices/flash`;

  return (
    <DevicesRegisterProvider answersCreateRequests={!isFlashPage}>
      <DevicesLayoutInner>{children}</DevicesLayoutInner>
    </DevicesRegisterProvider>
  );
}

function DevicesLayoutInner({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  const locale = useLocale();

  const base = `/${locale}/platform/devices`;
  // Any deeper segment (/devices/<deviceId>) is an individual device detail,
  // which renders without the section header (it provides its own back link).
  const isDetail = pathname !== base && pathname !== `${base}/`;

  if (isDetail) {
    return (
      <PageContainer width="fluid" className="space-y-6">
        {children}
      </PageContainer>
    );
  }

  return (
    <PageContainer width="fluid" className="space-y-6">
      {children}
    </PageContainer>
  );
}
