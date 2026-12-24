"use client";

import { fillPlaceholders } from "@/lib/public-plots/fill-placeholders";

import { cn } from "@repo/ui/lib/utils";

import { ButtonLink, unlessProductIsMissing } from "./button-link";
import { hasScreen, ProductScreen } from "./product-screen";
import styles from "./product-showcase.module.css";
import { PublicRichText } from "./public-rich-text";
import { present } from "./types";
import type { PublicHomeProduct } from "./types";

/**
 * The software itself: the web platform stands over the lower edge of the field, and the phone in
 * front of it. The phone is the first part of the entry.
 */
export function ProductShowcase({
  product,
  locale,
  hasProductPage,
}: {
  product: PublicHomeProduct["product"];
  locale: string;
  hasProductPage: boolean;
}) {
  const title = fillPlaceholders(product?.title, locale);
  if (!product || !title) return null;
  const phone = present(product.partsCollection).find(hasScreen);

  return (
    <section className={cn(styles.section, hasScreen(product) && styles.overField)}>
      <div className={cn("public-wrap", styles.stage, phone && styles.withPhone)}>
        <ProductScreen
          screen={product}
          frame="window"
          sizes="(min-width: 1000px) min(80vw, 1120px), 100vw"
          className={styles.window}
        />
        <ProductScreen
          screen={phone}
          frame="phone"
          sizes="(min-width: 1000px) 17vw, 40vw"
          className={styles.phone}
        />
        <div className={styles.text}>
          <h2>{title}</h2>
          <div>
            {product.text && <PublicRichText document={product.text.json} locale={locale} />}
            <p className="empty:hidden">
              <ButtonLink
                button={unlessProductIsMissing(product.link, locale, hasProductPage)}
                locale={locale}
              />
            </p>
          </div>
        </div>
      </div>
    </section>
  );
}
