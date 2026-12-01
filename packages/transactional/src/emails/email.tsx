import type { EmailRichTextInterface } from "../components/ctf-rich-text.js";
import { EmailRichText } from "../components/ctf-rich-text.js";
import type { EmailUnsubscribe } from "../components/email-layout.js";
import { EmailLayout } from "../components/email-layout.js";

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
