import { Button, Link, Section, Text } from "@react-email/components";

import type { EmailUnsubscribe } from "../../components/email-layout.tsx";
import { EmailLayout } from "../../components/email-layout.tsx";

export interface CalibrationRunAwaitingApprovalNotificationProps {
  deviceName: string;
  definitionName: string;
  actor: string;
  calibrationUrl: string;
  senderName?: string;
  host: string;
  baseUrl: string;
  unsubscribe?: EmailUnsubscribe;
}

export const CalibrationRunAwaitingApprovalNotification = ({
  deviceName,
  definitionName,
  actor,
  calibrationUrl,
  senderName = "openJII",
  host,
  baseUrl,
  unsubscribe,
}: CalibrationRunAwaitingApprovalNotificationProps) => {
  return (
    <EmailLayout
      preview={`A ${definitionName} calibration of ${deviceName} is waiting for approval`}
      senderName={senderName}
      host={host}
      baseUrl={baseUrl}
      unsubscribe={unsubscribe}
    >
      <Section className="rounded-t-xl bg-white px-8 pt-8 pb-4">
        <Text className="mt-0 mb-2 text-center text-[24px] font-semibold text-gray-800">
          A calibration is waiting for your approval
        </Text>
        <Text className="mt-0 mb-6 text-center text-[16px] leading-relaxed text-gray-600">
          {actor} ran the <strong>{definitionName}</strong> calibration of{" "}
          <strong>{deviceName}</strong> on openJII. Nothing changes on the device until someone who
          manages it approves the result. Review the coefficients and approve or reject the run.
        </Text>
        <Section className="mb-6 text-center">
          <Button
            className="rounded-lg bg-[#005E5E] px-8 py-4 font-semibold text-white no-underline"
            href={calibrationUrl}
          >
            Review calibration
          </Button>
        </Section>
        <Text className="mt-0 mb-0 text-center text-[14px] leading-relaxed text-gray-500">
          If you believe you received this email in error, please contact{" "}
          <Link href="mailto:openjii@jii.org">openjii@jii.org</Link>.
        </Text>
      </Section>
    </EmailLayout>
  );
};

export default CalibrationRunAwaitingApprovalNotification;
