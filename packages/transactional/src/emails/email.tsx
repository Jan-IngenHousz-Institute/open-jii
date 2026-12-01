import type { EmailRichTextInterface } from "../components/ctf-rich-text.tsx";
import { EmailRichText } from "../components/ctf-rich-text.tsx";
import type { EmailUnsubscribe } from "../components/email-layout.tsx";
import { EmailLayout } from "../components/email-layout.tsx";

export interface EmailProps {
  host: string;
  senderName?: string;
  baseUrl: string;
  cmsPreview: string;
  cmsContent: EmailRichTextInterface;
  unsubscribe?: EmailUnsubscribe;
}

export const Email = ({
  host,
  senderName = "openJII",
  baseUrl,
  cmsPreview,
  cmsContent,
  unsubscribe,
}: EmailProps) => {
  return (
    <EmailLayout
      preview={cmsPreview}
      senderName={senderName}
      host={host}
      baseUrl={baseUrl}
      unsubscribe={unsubscribe}
    >
      <EmailRichText json={cmsContent.json} links={cmsContent.links} />
    </EmailLayout>
  );
};

export default Email;
