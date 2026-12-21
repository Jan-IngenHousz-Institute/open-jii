import { render } from "@react-email/components";

import type { EmailUnsubscribe } from "../components/email-layout.tsx";
import { Email } from "../emails/email.tsx";
import {
  CalibrationRunAwaitingApprovalNotification,
  calibrationRunAwaitingApprovalPreview,
} from "../emails/fallbacks/calibration-run-awaiting-approval-notification.tsx";
import { getCmsEmail } from "../lib/contentful.ts";

export interface RenderCalibrationRunAwaitingApprovalNotificationParams {
  host: string;
  baseUrl: string;
  deviceName: string;
  definitionName?: string;
  actor: string;
  calibrationUrl: string;
  unsubscribe?: EmailUnsubscribe;
}

export interface RenderedEmail {
  html: string;
  text: string;
  preview: string;
}

export async function renderCalibrationRunAwaitingApprovalNotification(
  params: RenderCalibrationRunAwaitingApprovalNotificationParams,
): Promise<RenderedEmail> {
  const { host, baseUrl, deviceName, definitionName, actor, calibrationUrl, unsubscribe } = params;

  // A CMS entry can only fill placeholders, so the nameless sentence is its own entry.
  const emailData = definitionName
    ? await getCmsEmail("calibration-run-awaiting-approval-notification", {
        host,
        baseUrl,
        deviceName,
        definitionName,
        actor,
        calibrationUrl,
      })
    : await getCmsEmail("calibration-run-awaiting-approval-unnamed-notification", {
        host,
        baseUrl,
        deviceName,
        actor,
        calibrationUrl,
      });

  if (!emailData) {
    const html = await render(
      CalibrationRunAwaitingApprovalNotification({
        host,
        baseUrl,
        deviceName,
        definitionName,
        actor,
        calibrationUrl,
        unsubscribe,
      }),
      {},
    );
    const text = await render(
      CalibrationRunAwaitingApprovalNotification({
        host,
        baseUrl,
        deviceName,
        definitionName,
        actor,
        calibrationUrl,
        unsubscribe,
      }),
      { plainText: true },
    );
    return {
      html,
      text,
      preview: calibrationRunAwaitingApprovalPreview(deviceName, definitionName),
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
