import {
  isProductPageHref,
  publicNavigationHref,
} from "@/components/navigation/public-navigation-links";
import Link from "next/link";

import type { ButtonFieldsFragment } from "@repo/cms/lib/__generated/sdk";
import { Button } from "@repo/ui/components/button";
import { publicButtonClass } from "@repo/ui/components/public-site/gold-link";
import { cn } from "@repo/ui/lib/utils";

interface ButtonLinkProps {
  button: ButtonFieldsFragment | null;
  locale: string;
  className?: string;
}

/** A `componentButton` as a link. Nothing while the entry has no label or no usable address. */
export function ButtonLink({ button, locale, className }: ButtonLinkProps) {
  const label = button?.label?.trim();
  const href = button?.url ? publicNavigationHref(button.url, locale) : null;
  if (!label || !href) return null;

  return (
    <Link href={href} className={className}>
      {label}
    </Link>
  );
}

/** The button, or nothing while it leads to the Product page and there is no such page. */
export function unlessProductIsMissing(
  button: ButtonFieldsFragment | null,
  locale: string,
  hasProductPage: boolean,
) {
  const href = button?.url ? publicNavigationHref(button.url, locale) : null;
  return href && isProductPageHref(href) && !hasProductPage ? null : button;
}

/** The gold sign-up button. */
export function GoldButtonLink({ button, locale }: Omit<ButtonLinkProps, "className">) {
  if (!button?.label?.trim() || !button.url || !publicNavigationHref(button.url, locale)) {
    return null;
  }
  return (
    <Button
      asChild
      className={cn(
        publicButtonClass,
        "border-brand-accent bg-brand-accent text-brand-chrome hover:bg-brand-accent/90 no-underline",
      )}
    >
      <ButtonLink button={button} locale={locale} />
    </Button>
  );
}
