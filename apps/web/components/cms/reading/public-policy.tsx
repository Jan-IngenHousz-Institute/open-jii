"use client";

import { QuietOpening } from "@/components/public-site/quiet-opening";
import {
  useContentfulInspectorMode,
  useContentfulLiveUpdates,
} from "@contentful/live-preview/react";
import { useMemo } from "react";

import type {
  PageCookiePolicyFieldsFragment,
  PagePoliciesFieldsFragment,
  PageTermsAndConditionsFieldsFragment,
} from "@repo/cms/lib/__generated/sdk";

import { readDocument } from "./read-document";
import { ReadingLayout } from "./reading-layout";
import { ReadingText } from "./reading-text";
import type { ReadingLinks } from "./reading-text";
import { SectionList } from "./section-list";

interface PublicPolicyProps {
  page:
    | PagePoliciesFieldsFragment
    | PageTermsAndConditionsFieldsFragment
    | PageCookiePolicyFieldsFragment;
  locale: string;
  /** Follows the editor's typing in Contentful's preview. */
  preview?: boolean;
}

/** The policies, the terms and the cookie policy: a title, and a long text with its sections beside it. */
export function PublicPolicy({ page: pageData, locale, preview = false }: PublicPolicyProps) {
  const page = useContentfulLiveUpdates(pageData, { skip: !preview, locale });
  const inspectorProps = useContentfulInspectorMode({ entryId: pageData.sys.id, locale });
  const text = page.content?.json;
  const sections = useMemo(() => (text ? readDocument(text).sections : []), [text]);

  return (
    <>
      <QuietOpening title={page.title ?? ""} />
      <ReadingLayout aside={<SectionList sections={sections} onPhones />}>
        {text && (
          <div {...inspectorProps({ fieldId: "content" })}>
            <ReadingText
              document={text}
              links={page.content?.links as ReadingLinks | undefined}
              locale={locale}
            />
          </div>
        )}
      </ReadingLayout>
    </>
  );
}
