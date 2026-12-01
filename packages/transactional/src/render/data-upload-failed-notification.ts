import { render } from "@react-email/components";

import type { EmailUnsubscribe } from "../components/email-layout.tsx";
import { Email } from "../emails/email.tsx";
import { DataUploadFailedNotification } from "../emails/fallbacks/data-upload-failed-notification.tsx";
import { getCmsEmail } from "../lib/contentful.ts";

export interface RenderDataUploadFailedNotificationParams {
  host: string;
  baseUrl: string;
  experimentName: string;
  tableName: string;
  dataUrl: string;
  unsubscribe?: EmailUnsubscribe;
}

export interface RenderedEmail {
  html: string;
  text: string;
  preview: string;
}

export async function renderDataUploadFailedNotification(
  params: RenderDataUploadFailedNotificationParams,
): Promise<RenderedEmail> {
  const { host, baseUrl, experimentName, tableName, dataUrl, unsubscribe } = params;

  const emailData = await getCmsEmail("data-upload-failed-notification", {
    host,
    baseUrl,
    experimentName,
    tableName,
    dataUrl,
  });

  if (!emailData) {
    const html = await render(
      DataUploadFailedNotification({
        host,
        baseUrl,
        experimentName,
        tableName,
        dataUrl,
        unsubscribe,
      }),
      {},
    );
    const text = await render(
      DataUploadFailedNotification({
        host,
        baseUrl,
        experimentName,
        tableName,
        dataUrl,
        unsubscribe,
      }),
      { plainText: true },
    );
    return {
      html,
      text,
      preview: `Your upload to ${tableName} in ${experimentName} failed`,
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
