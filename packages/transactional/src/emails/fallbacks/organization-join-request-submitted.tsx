import { Button, Section, Text } from "@react-email/components";

import type { EmailUnsubscribe } from "../../components/email-layout.tsx";
import { EmailLayout } from "../../components/email-layout.tsx";

export interface OrganizationJoinRequestSubmittedProps {
  organizationName: string;
  organizationUrl: string;
  requesterName: string;
  message?: string;
  senderName?: string;
  host: string;
  baseUrl: string;
  unsubscribe?: EmailUnsubscribe;
}

export const OrganizationJoinRequestSubmitted = ({
  organizationName,
  organizationUrl,
  requesterName,
  message,
  senderName = "openJII",
  host,
  baseUrl,
  unsubscribe,
}: OrganizationJoinRequestSubmittedProps) => {
  return (
    <EmailLayout
      preview={`${requesterName} requested to join ${organizationName}`}
      senderName={senderName}
      host={host}
      baseUrl={baseUrl}
      unsubscribe={unsubscribe}
    >
      <Section className="rounded-t-xl bg-white px-8 pt-8 pb-4">
        <Text className="mt-0 mb-2 text-center text-[24px] font-semibold text-gray-800">
          New request to join your organization
        </Text>
        <Text className="mt-0 mb-4 text-center text-[16px] leading-relaxed text-gray-600">
          <strong>{requesterName}</strong> has requested to join <strong>{organizationName}</strong>
          .
        </Text>
        {message ? (
          <Section className="mb-6 rounded-lg bg-gray-50 px-6 py-4">
            <Text className="mt-0 mb-1 text-[13px] font-medium tracking-wide text-gray-500 uppercase">
              Message from the requester
            </Text>
            <Text className="mt-0 mb-0 text-[15px] leading-relaxed text-gray-700">{message}</Text>
          </Section>
        ) : null}
        <Section className="mb-6 text-center">
          <Button
            className="rounded-lg bg-[#005E5E] px-8 py-4 font-semibold text-white no-underline"
            href={organizationUrl}
          >
            Review request
          </Button>
        </Section>
        <Text className="mt-0 mb-0 text-center text-[14px] leading-relaxed text-gray-500">
          Open the organization to approve or reject this request.
        </Text>
      </Section>
    </EmailLayout>
  );
};

export default OrganizationJoinRequestSubmitted;
