import { render } from "@react-email/components";

import type { EmailUnsubscribe } from "../components/email-layout.tsx";
import { Email } from "../emails/email.tsx";
import { JoinRequestSubmitted } from "../emails/fallbacks/join-request-submitted.tsx";
import { getCmsEmail } from "../lib/contentful.ts";

export interface RenderJoinRequestSubmittedParams {
  host: string;
  experimentName: string;
  experimentUrl: string;
  requesterName: string;
  message?: string;
  baseUrl: string;
  unsubscribe?: EmailUnsubscribe;
}

export interface RenderedEmail {
  html: string;
  text: string;
  preview: string;
}

export async function renderJoinRequestSubmitted(
  params: RenderJoinRequestSubmittedParams,
): Promise<RenderedEmail> {
  const { host, baseUrl, experimentName, experimentUrl, requesterName, message, unsubscribe } =
    params;

  const emailData = await getCmsEmail("join-request-submitted", {
    host,
    baseUrl,
    experimentName,
    experimentUrl,
    requesterName,
    message: message ?? "",
  });

  if (!emailData) {
    const props = {
      host,
      experimentName,
      experimentUrl,
      requesterName,
      message,
      baseUrl,
      unsubscribe,
    };
    const html = await render(JoinRequestSubmitted(props), {});
    const text = await render(JoinRequestSubmitted(props), { plainText: true });
    return {
      html,
      text,
      preview: `${requesterName} requested to join ${experimentName}`,
    };
  }

  const html = await render(
    Email({
      host,
      baseUrl,
      cmsPreview: emailData.preview,
      cmsContent: emailData.content,
      unsubscribe,
    }),
    {},
  );

  const text = await render(
    Email({
      host,
      baseUrl,
      cmsPreview: emailData.preview,
      cmsContent: emailData.content,
      unsubscribe,
    }),
    { plainText: true },
  );

  return { html, text, preview: emailData.preview };
}
