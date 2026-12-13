import { Section, Text } from "@react-email/components";

import type { EmailUnsubscribe } from "../../components/email-layout.tsx";
import { EmailLayout } from "../../components/email-layout.tsx";

export interface ResourceDeletedNotificationProps {
  resourceKind: string;
  resourceName: string;
  actor: string;
  senderName?: string;
  host: string;
  baseUrl: string;
  unsubscribe?: EmailUnsubscribe;
}

export const ResourceDeletedNotification = ({
  resourceKind,
  resourceName,
  actor,
  senderName = "openJII",
  host,
  baseUrl,
  unsubscribe,
}: ResourceDeletedNotificationProps) => {
  return (
    <EmailLayout
      preview={`${resourceName} was deleted on openJII`}
      senderName={senderName}
      host={host}
      baseUrl={baseUrl}
      unsubscribe={unsubscribe}
    >
      <Section className="rounded-t-xl bg-white px-8 pt-8 pb-4">
        <Text className="mt-0 mb-2 text-center text-[24px] font-semibold text-gray-800">
          {resourceName} was deleted
        </Text>
        <Text className="mt-0 mb-6 text-center text-[16px] leading-relaxed text-gray-600">
          <strong>{actor}</strong> deleted the {resourceKind} <strong>{resourceName}</strong>. It is
          no longer available on openJII.
        </Text>
        <Text className="mt-0 mb-0 text-center text-[14px] leading-relaxed text-gray-500">
          If you have any questions, please contact the person who deleted it.
        </Text>
      </Section>
    </EmailLayout>
  );
};

export default ResourceDeletedNotification;
