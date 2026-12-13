import { Button, Section, Text } from "@react-email/components";

import type { EmailUnsubscribe } from "../../components/email-layout.tsx";
import { EmailLayout } from "../../components/email-layout.tsx";

export interface ProjectTransferCompleteProps {
  experimentName: string;
  experimentUrl: string;
  senderName?: string;
  host: string;
  baseUrl: string;
  unsubscribe?: EmailUnsubscribe;
}

export const ProjectTransferComplete = ({
  experimentName,
  experimentUrl,
  senderName = "openJII",
  host,
  baseUrl,
  unsubscribe,
}: ProjectTransferCompleteProps) => {
  return (
    <EmailLayout
      preview="Your project transfer has been completed"
      senderName={senderName}
      host={host}
      baseUrl={baseUrl}
      unsubscribe={unsubscribe}
    >
      <Section className="rounded-t-xl bg-white px-8 pt-8 pb-4">
        <Text className="mt-0 mb-2 text-center text-[24px] font-semibold text-gray-800">
          Project Transfer Complete
        </Text>
        <Text className="mt-0 mb-6 text-center text-[16px] leading-relaxed text-gray-600">
          The project <strong>{experimentName}</strong> has been successfully transferred to your
          account.
        </Text>
        <Section className="mb-6 text-center">
          <Button
            className="rounded-lg bg-[#005E5E] px-8 py-4 font-semibold text-white no-underline"
            href={experimentUrl}
          >
            View Project
          </Button>
        </Section>
        <Text className="mt-0 mb-0 text-center text-[14px] leading-relaxed text-gray-500">
          If you did not expect this transfer, please contact your administrator immediately.
        </Text>
      </Section>
    </EmailLayout>
  );
};

export default ProjectTransferComplete;
