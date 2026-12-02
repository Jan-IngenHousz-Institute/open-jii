import { render } from "@react-email/components";

import type { EmailUnsubscribe } from "../components/email-layout.tsx";
import { Email } from "../emails/email.tsx";
import { OrganizationMembershipRemoved } from "../emails/fallbacks/organization-membership-removed.tsx";
import { getCmsEmail } from "../lib/contentful.ts";

export interface RenderOrganizationMembershipRemovedParams {
  host: string;
  baseUrl: string;
  organizationName: string;
  actor: string;
  unsubscribe?: EmailUnsubscribe;
}

export interface RenderedEmail {
  html: string;
  text: string;
  preview: string;
}

export async function renderOrganizationMembershipRemoved(
  params: RenderOrganizationMembershipRemovedParams,
): Promise<RenderedEmail> {
  const { host, baseUrl, organizationName, actor, unsubscribe } = params;

  const emailData = await getCmsEmail("organization-membership-removed", {
    host,
    baseUrl,
    organizationName,
    actor,
  });

  if (!emailData) {
    const props = { host, baseUrl, organizationName, actor, unsubscribe };
    const html = await render(OrganizationMembershipRemoved(props), {});
    const text = await render(OrganizationMembershipRemoved(props), { plainText: true });
    return { html, text, preview: `You were removed from ${organizationName}` };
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
