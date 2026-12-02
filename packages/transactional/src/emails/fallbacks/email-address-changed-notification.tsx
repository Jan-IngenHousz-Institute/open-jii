import { Link, Section, Text } from "@react-email/components";

import { EmailLayout } from "../../components/email-layout.tsx";

export interface EmailAddressChangedNotificationProps {
  senderName?: string;
  host: string;
  baseUrl: string;
}

export const EmailAddressChangedNotification = ({
  senderName = "openJII",
  host,
  baseUrl,
}: EmailAddressChangedNotificationProps) => {
  return (
    <EmailLayout
      preview="The email address on your openJII account was changed"
      senderName={senderName}
      host={host}
      baseUrl={baseUrl}
    >
      <Section className="rounded-t-xl bg-white px-8 pb-4 pt-8">
        <Text className="mb-2 mt-0 text-center text-[24px] font-semibold text-gray-800">
          Your email address was changed
        </Text>
        <Text className="mb-6 mt-0 text-center text-[16px] leading-relaxed text-gray-600">
          The email address on your openJII account was changed, and is no longer this one. Sign-in
          codes and openJII emails now go to the new address.
        </Text>
        <Text className="mb-0 mt-0 text-center text-[16px] leading-relaxed text-gray-600">
          If this was you, there is nothing to do. If it was not, write to{" "}
          <Link href="mailto:openjii@jii.org">openjii@jii.org</Link>.
        </Text>
      </Section>
    </EmailLayout>
  );
};

export default EmailAddressChangedNotification;
