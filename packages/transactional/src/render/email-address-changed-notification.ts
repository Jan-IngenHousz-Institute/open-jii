import { render } from "@react-email/components";

import { Email } from "../emails/email.tsx";
import { EmailAddressChangedNotification } from "../emails/fallbacks/email-address-changed-notification.tsx";
import { getCmsEmail } from "../lib/contentful.ts";

export interface RenderEmailAddressChangedNotificationParams {
  host: string;
  baseUrl: string;
}

export interface RenderedEmail {
  html: string;
  text: string;
  preview: string;
}

export async function renderEmailAddressChangedNotification(
  params: RenderEmailAddressChangedNotificationParams,
): Promise<RenderedEmail> {
  const { host, baseUrl } = params;

  const emailData = await getCmsEmail("email-address-changed-notification", { host, baseUrl });

  if (!emailData) {
    const props = { host, baseUrl };
    const html = await render(EmailAddressChangedNotification(props), {});
    const text = await render(EmailAddressChangedNotification(props), { plainText: true });
    return { html, text, preview: "The email address on your openJII account was changed" };
  }

  const html = await render(
    Email({
      host,
      baseUrl,
      cmsPreview: emailData.preview,
      cmsContent: emailData.content,
    }),
    {},
  );

  const text = await render(
    Email({
      host,
      baseUrl,
      cmsPreview: emailData.preview,
      cmsContent: emailData.content,
    }),
    { plainText: true },
  );

  return { html, text, preview: emailData.preview };
}
