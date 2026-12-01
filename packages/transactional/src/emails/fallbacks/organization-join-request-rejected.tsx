import { Section, Text } from "@react-email/components";

import type { EmailUnsubscribe } from "../../components/email-layout.tsx";
import { EmailLayout } from "../../components/email-layout.tsx";

export interface OrganizationJoinRequestRejectedProps {
  organizationName: string;
  senderName?: string;
  host: string;
  baseUrl: string;
  unsubscribe?: EmailUnsubscribe;
}

export const OrganizationJoinRequestRejected = ({
  organizationName,
  senderName = "openJII",
  host,
  baseUrl,
  unsubscribe,
}: OrganizationJoinRequestRejectedProps) => {
  return (
    <EmailLayout
      preview={`Update on your request to join ${organizationName}`}
      senderName={senderName}
      host={host}
      baseUrl={baseUrl}
      unsubscribe={unsubscribe}
    >
      <Section className="rounded-t-xl bg-white px-8 pb-4 pt-8">
        <Text className="mb-2 mt-0 text-center text-[24px] font-semibold text-gray-800">
          Update on your join request
        </Text>
        <Text className="mb-6 mt-0 text-center text-[16px] leading-relaxed text-gray-600">
          Your request to join <strong>{organizationName}</strong> was not accepted at this time.
        </Text>
        <Text className="mb-0 mt-0 text-center text-[14px] leading-relaxed text-gray-500">
          You can continue to explore other organizations on openJII.
        </Text>
      </Section>
    </EmailLayout>
  );
};

export default OrganizationJoinRequestRejected;
