import { HAS_PRODUCT_PAGE, PLATFORM_URL, platformUrl } from "./platform-url";

// The header and footer of the public website, as they stand on every docs page. Editors keep the
// website's own links in Contentful, which this static site cannot see, so a change there is made
// here too and shows with the next build.
export const SITE_HOME = PLATFORM_URL;
// With its language: the redirect from "/login" hides where the visitor comes from, and the choice of
// light or dark would be lost.
export const LOG_IN = platformUrl("/en-US/login");

export const SITE_LINKS = [
  // The Product and Plots pages come with the new website, so both wait for the same switch.
  ...(HAS_PRODUCT_PAGE
    ? [
        { id: "product", label: "Product", href: platformUrl("/product") },
        { id: "plots", label: "Plots", href: platformUrl("/plots") },
      ]
    : []),
  { id: "docs", label: "Docs", href: "/" },
  { id: "blog", label: "Blog", href: platformUrl("/blog") },
  { id: "faq", label: "FAQ", href: platformUrl("/faq") },
];

export const SUPPORT_LINKS = [
  { id: "policies", label: "Privacy & Usage policies", href: platformUrl("/policies") },
  { id: "terms", label: "Terms & conditions", href: platformUrl("/terms-and-conditions") },
  { id: "status", label: "Status", href: "https://status.openjii.org" },
  {
    id: "missing-readings",
    label: "Missing readings?",
    href: "/guide/measuring/offline-sync#why-an-upload-failed",
  },
];

export const RELEASES = platformUrl("/releases");
export const NEWSLETTER = platformUrl("/#newsletter");
