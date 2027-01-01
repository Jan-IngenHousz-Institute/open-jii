import { GITHUB_URL } from "@/lib/github";
import { LOG_IN, NEWSLETTER, RELEASES, SITE_LINKS, SUPPORT_LINKS } from "@/lib/site-links";

import { footerLinkClass, PublicFooter } from "@repo/ui/components/public-site/public-footer";
import { cn } from "@repo/ui/lib/utils";

/** The footer of the public website. Its newsletter form needs the web app, so a link leads there. */
export function SiteFooter() {
  return (
    <PublicFooter
      logo="/img/openjii-logo-horizontal-yellow-transparent.png"
      about={{
        text: "openJII is free, open-source software from the Jan IngenHousz Institute, a non-profit research institute.",
      }}
      action={{ href: LOG_IN, label: "Sign up for free" }}
      lists={[
        { id: "menu", title: { text: "Menu" }, entries: SITE_LINKS },
        { id: "support", title: { text: "Support" }, entries: SUPPORT_LINKS },
      ]}
      linksLabel="Footer"
      newsletter={
        <div>
          <h2 className="mb-2 text-[1.1875rem] font-semibold leading-tight">Newsletter</h2>
          <p>Community updates from openJII, straight to your inbox.</p>
          <a
            href={NEWSLETTER}
            className={cn("inline-block py-1.5 underline underline-offset-4", footerLinkClass)}
          >
            Subscribe on the website
          </a>
        </div>
      }
      copyright={{ text: "© 2026 Jan IngenHousz Institute" }}
      smallLinks={
        <>
          <a href={RELEASES} className={footerLinkClass}>
            Releases
          </a>
          <a
            href={GITHUB_URL}
            target="_blank"
            rel="noopener noreferrer"
            className={footerLinkClass}
          >
            GitHub
          </a>
        </>
      }
    />
  );
}
