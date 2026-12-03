import { render } from "@react-email/components";

import type { EmailUnsubscribe } from "../components/email-layout.tsx";
import { Email } from "../emails/email.tsx";
import { ProjectTransferComplete } from "../emails/fallbacks/project-transfer-complete.tsx";
import { getCmsEmail } from "../lib/contentful.ts";

export interface RenderProjectTransferCompleteParams {
  host: string;
  experimentName: string;
  experimentUrl: string;
  baseUrl: string;
  unsubscribe?: EmailUnsubscribe;
}

export interface RenderedEmail {
  html: string;
  text: string;
  preview: string;
}

export async function renderProjectTransferComplete(
  params: RenderProjectTransferCompleteParams,
): Promise<RenderedEmail> {
  const { host, experimentName, experimentUrl, baseUrl, unsubscribe } = params;

  const emailData = await getCmsEmail("project-transfer-complete", {
    host,
    baseUrl,
    experimentName,
    experimentUrl,
  });

  if (!emailData) {
    const html = await render(
      ProjectTransferComplete({ host, experimentName, experimentUrl, baseUrl, unsubscribe }),
      {},
    );
    const text = await render(
      ProjectTransferComplete({ host, experimentName, experimentUrl, baseUrl, unsubscribe }),
      { plainText: true },
    );
    return { html, text, preview: "Your project transfer has been completed" };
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
