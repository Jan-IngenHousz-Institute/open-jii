import type {
  PageHomePartnersFieldsFragment,
  ProductFeatureFieldsFragment,
  PublicFeatureFieldsFragment,
  PublicHeroFieldsFragment,
  PublicHomeProductFieldsFragment,
  PublicHomeSectionsFieldsFragment,
} from "@repo/cms/lib/__generated/sdk";

// Every field may be empty: an entry can be half filled or its links unpublished.

export type PublicFeature = PublicFeatureFieldsFragment;

/** A part that shows the software: it may have a picture for dark and for phones, and an anchor. */
export type ProductFeature = ProductFeatureFieldsFragment;

/** What the home page tells about the software, also from the `pageHomeFeatures` entry. */
export type PublicHomeProduct = PublicHomeProductFieldsFragment;

/** The `pageHomeHero` entry. */
export type PublicHero = Omit<PublicHeroFieldsFragment, "__typename">;

/** The home page's part of the `pageHomeFeatures` entry. */
export type PublicHomeSections = PublicHomeSectionsFieldsFragment;

/** The `pageHomePartners` entry, which the home page before this one already shows. */
export type PublicPartners = Pick<PageHomePartnersFieldsFragment, "partnersCollection">;

export function present<T>(collection: { items: (T | null)[] } | null | undefined): T[] {
  return (collection?.items ?? []).filter((item): item is T & NonNullable<T> => item != null);
}
