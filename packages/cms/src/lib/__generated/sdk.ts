import type { Document } from "@contentful/rich-text-types";
import { type GraphQLClient, type RequestOptions } from "graphql-request";
import gql from "graphql-tag";

type GraphQLClientRequestHeaders = RequestOptions["requestHeaders"];
/** Internal type. DO NOT USE DIRECTLY. */
type Exact<T extends { [key: string]: unknown }> = { [K in keyof T]: T[K] };
/** Internal type. DO NOT USE DIRECTLY. */
export type Incremental<T> =
  | T
  | { [P in keyof T]?: P extends " $fragmentName" | "__typename" ? T[P] : never };
export type ContentfulMetadataConceptsDescendantsFilter = {
  id_contains_all?: Array<string | null | undefined> | null | undefined;
  id_contains_none?: Array<string | null | undefined> | null | undefined;
  id_contains_some?: Array<string | null | undefined> | null | undefined;
};

export type ContentfulMetadataConceptsFilter = {
  descendants?: ContentfulMetadataConceptsDescendantsFilter | null | undefined;
  id_contains_all?: Array<string | null | undefined> | null | undefined;
  id_contains_none?: Array<string | null | undefined> | null | undefined;
  id_contains_some?: Array<string | null | undefined> | null | undefined;
};

export type ContentfulMetadataFilter = {
  concepts?: ContentfulMetadataConceptsFilter | null | undefined;
  concepts_exists?: boolean | null | undefined;
  tags?: ContentfulMetadataTagsFilter | null | undefined;
  tags_exists?: boolean | null | undefined;
};

export type ContentfulMetadataTagsFilter = {
  id_contains_all?: Array<string | null | undefined> | null | undefined;
  id_contains_none?: Array<string | null | undefined> | null | undefined;
  id_contains_some?: Array<string | null | undefined> | null | undefined;
};

export type PageBlogPostFilter = {
  AND?: Array<PageBlogPostFilter | null | undefined> | null | undefined;
  OR?: Array<PageBlogPostFilter | null | undefined> | null | undefined;
  author?: CfComponentAuthorNestedFilter | null | undefined;
  author_exists?: boolean | null | undefined;
  content_contains?: string | null | undefined;
  content_exists?: boolean | null | undefined;
  content_not_contains?: string | null | undefined;
  contentfulMetadata?: ContentfulMetadataFilter | null | undefined;
  featuredImage_exists?: boolean | null | undefined;
  internalName?: string | null | undefined;
  internalName_contains?: string | null | undefined;
  internalName_exists?: boolean | null | undefined;
  internalName_in?: Array<string | null | undefined> | null | undefined;
  internalName_not?: string | null | undefined;
  internalName_not_contains?: string | null | undefined;
  internalName_not_in?: Array<string | null | undefined> | null | undefined;
  publishedDate?: string | null | undefined;
  publishedDate_exists?: boolean | null | undefined;
  publishedDate_gt?: string | null | undefined;
  publishedDate_gte?: string | null | undefined;
  publishedDate_in?: Array<string | null | undefined> | null | undefined;
  publishedDate_lt?: string | null | undefined;
  publishedDate_lte?: string | null | undefined;
  publishedDate_not?: string | null | undefined;
  publishedDate_not_in?: Array<string | null | undefined> | null | undefined;
  relatedBlogPosts?: CfPageBlogPostNestedFilter | null | undefined;
  relatedBlogPostsCollection_exists?: boolean | null | undefined;
  seoFields?: CfComponentSeoNestedFilter | null | undefined;
  seoFields_exists?: boolean | null | undefined;
  shortDescription?: string | null | undefined;
  shortDescription_contains?: string | null | undefined;
  shortDescription_exists?: boolean | null | undefined;
  shortDescription_in?: Array<string | null | undefined> | null | undefined;
  shortDescription_not?: string | null | undefined;
  shortDescription_not_contains?: string | null | undefined;
  shortDescription_not_in?: Array<string | null | undefined> | null | undefined;
  slug?: string | null | undefined;
  slug_contains?: string | null | undefined;
  slug_exists?: boolean | null | undefined;
  slug_in?: Array<string | null | undefined> | null | undefined;
  slug_not?: string | null | undefined;
  slug_not_contains?: string | null | undefined;
  slug_not_in?: Array<string | null | undefined> | null | undefined;
  sys?: SysFilter | null | undefined;
  title?: string | null | undefined;
  title_contains?: string | null | undefined;
  title_exists?: boolean | null | undefined;
  title_in?: Array<string | null | undefined> | null | undefined;
  title_not?: string | null | undefined;
  title_not_contains?: string | null | undefined;
  title_not_in?: Array<string | null | undefined> | null | undefined;
};

export type PageBlogPostOrder =
  | "internalName_ASC"
  | "internalName_DESC"
  | "publishedDate_ASC"
  | "publishedDate_DESC"
  | "slug_ASC"
  | "slug_DESC"
  | "sys_firstPublishedAt_ASC"
  | "sys_firstPublishedAt_DESC"
  | "sys_id_ASC"
  | "sys_id_DESC"
  | "sys_publishedAt_ASC"
  | "sys_publishedAt_DESC"
  | "sys_publishedVersion_ASC"
  | "sys_publishedVersion_DESC"
  | "title_ASC"
  | "title_DESC";

export type SysFilter = {
  firstPublishedAt?: string | null | undefined;
  firstPublishedAt_exists?: boolean | null | undefined;
  firstPublishedAt_gt?: string | null | undefined;
  firstPublishedAt_gte?: string | null | undefined;
  firstPublishedAt_in?: Array<string | null | undefined> | null | undefined;
  firstPublishedAt_lt?: string | null | undefined;
  firstPublishedAt_lte?: string | null | undefined;
  firstPublishedAt_not?: string | null | undefined;
  firstPublishedAt_not_in?: Array<string | null | undefined> | null | undefined;
  id?: string | null | undefined;
  id_contains?: string | null | undefined;
  id_exists?: boolean | null | undefined;
  id_in?: Array<string | null | undefined> | null | undefined;
  id_not?: string | null | undefined;
  id_not_contains?: string | null | undefined;
  id_not_in?: Array<string | null | undefined> | null | undefined;
  publishedAt?: string | null | undefined;
  publishedAt_exists?: boolean | null | undefined;
  publishedAt_gt?: string | null | undefined;
  publishedAt_gte?: string | null | undefined;
  publishedAt_in?: Array<string | null | undefined> | null | undefined;
  publishedAt_lt?: string | null | undefined;
  publishedAt_lte?: string | null | undefined;
  publishedAt_not?: string | null | undefined;
  publishedAt_not_in?: Array<string | null | undefined> | null | undefined;
  publishedVersion?: number | null | undefined;
  publishedVersion_exists?: boolean | null | undefined;
  publishedVersion_gt?: number | null | undefined;
  publishedVersion_gte?: number | null | undefined;
  publishedVersion_in?: Array<number | null | undefined> | null | undefined;
  publishedVersion_lt?: number | null | undefined;
  publishedVersion_lte?: number | null | undefined;
  publishedVersion_not?: number | null | undefined;
  publishedVersion_not_in?: Array<number | null | undefined> | null | undefined;
};

export type CfComponentAuthorNestedFilter = {
  AND?: Array<CfComponentAuthorNestedFilter | null | undefined> | null | undefined;
  OR?: Array<CfComponentAuthorNestedFilter | null | undefined> | null | undefined;
  avatar_exists?: boolean | null | undefined;
  contentfulMetadata?: ContentfulMetadataFilter | null | undefined;
  internalName?: string | null | undefined;
  internalName_contains?: string | null | undefined;
  internalName_exists?: boolean | null | undefined;
  internalName_in?: Array<string | null | undefined> | null | undefined;
  internalName_not?: string | null | undefined;
  internalName_not_contains?: string | null | undefined;
  internalName_not_in?: Array<string | null | undefined> | null | undefined;
  name?: string | null | undefined;
  name_contains?: string | null | undefined;
  name_exists?: boolean | null | undefined;
  name_in?: Array<string | null | undefined> | null | undefined;
  name_not?: string | null | undefined;
  name_not_contains?: string | null | undefined;
  name_not_in?: Array<string | null | undefined> | null | undefined;
  profession?: string | null | undefined;
  profession_contains?: string | null | undefined;
  profession_exists?: boolean | null | undefined;
  profession_in?: Array<string | null | undefined> | null | undefined;
  profession_not?: string | null | undefined;
  profession_not_contains?: string | null | undefined;
  profession_not_in?: Array<string | null | undefined> | null | undefined;
  sys?: SysFilter | null | undefined;
};

export type CfComponentSeoNestedFilter = {
  AND?: Array<CfComponentSeoNestedFilter | null | undefined> | null | undefined;
  OR?: Array<CfComponentSeoNestedFilter | null | undefined> | null | undefined;
  canonicalUrl?: string | null | undefined;
  canonicalUrl_contains?: string | null | undefined;
  canonicalUrl_exists?: boolean | null | undefined;
  canonicalUrl_in?: Array<string | null | undefined> | null | undefined;
  canonicalUrl_not?: string | null | undefined;
  canonicalUrl_not_contains?: string | null | undefined;
  canonicalUrl_not_in?: Array<string | null | undefined> | null | undefined;
  contentfulMetadata?: ContentfulMetadataFilter | null | undefined;
  internalName?: string | null | undefined;
  internalName_contains?: string | null | undefined;
  internalName_exists?: boolean | null | undefined;
  internalName_in?: Array<string | null | undefined> | null | undefined;
  internalName_not?: string | null | undefined;
  internalName_not_contains?: string | null | undefined;
  internalName_not_in?: Array<string | null | undefined> | null | undefined;
  nofollow?: boolean | null | undefined;
  nofollow_exists?: boolean | null | undefined;
  nofollow_not?: boolean | null | undefined;
  noindex?: boolean | null | undefined;
  noindex_exists?: boolean | null | undefined;
  noindex_not?: boolean | null | undefined;
  pageDescription?: string | null | undefined;
  pageDescription_contains?: string | null | undefined;
  pageDescription_exists?: boolean | null | undefined;
  pageDescription_in?: Array<string | null | undefined> | null | undefined;
  pageDescription_not?: string | null | undefined;
  pageDescription_not_contains?: string | null | undefined;
  pageDescription_not_in?: Array<string | null | undefined> | null | undefined;
  pageTitle?: string | null | undefined;
  pageTitle_contains?: string | null | undefined;
  pageTitle_exists?: boolean | null | undefined;
  pageTitle_in?: Array<string | null | undefined> | null | undefined;
  pageTitle_not?: string | null | undefined;
  pageTitle_not_contains?: string | null | undefined;
  pageTitle_not_in?: Array<string | null | undefined> | null | undefined;
  shareImagesCollection_exists?: boolean | null | undefined;
  sys?: SysFilter | null | undefined;
};

export type CfPageBlogPostNestedFilter = {
  AND?: Array<CfPageBlogPostNestedFilter | null | undefined> | null | undefined;
  OR?: Array<CfPageBlogPostNestedFilter | null | undefined> | null | undefined;
  author_exists?: boolean | null | undefined;
  content_contains?: string | null | undefined;
  content_exists?: boolean | null | undefined;
  content_not_contains?: string | null | undefined;
  contentfulMetadata?: ContentfulMetadataFilter | null | undefined;
  featuredImage_exists?: boolean | null | undefined;
  internalName?: string | null | undefined;
  internalName_contains?: string | null | undefined;
  internalName_exists?: boolean | null | undefined;
  internalName_in?: Array<string | null | undefined> | null | undefined;
  internalName_not?: string | null | undefined;
  internalName_not_contains?: string | null | undefined;
  internalName_not_in?: Array<string | null | undefined> | null | undefined;
  publishedDate?: string | null | undefined;
  publishedDate_exists?: boolean | null | undefined;
  publishedDate_gt?: string | null | undefined;
  publishedDate_gte?: string | null | undefined;
  publishedDate_in?: Array<string | null | undefined> | null | undefined;
  publishedDate_lt?: string | null | undefined;
  publishedDate_lte?: string | null | undefined;
  publishedDate_not?: string | null | undefined;
  publishedDate_not_in?: Array<string | null | undefined> | null | undefined;
  relatedBlogPostsCollection_exists?: boolean | null | undefined;
  seoFields_exists?: boolean | null | undefined;
  shortDescription?: string | null | undefined;
  shortDescription_contains?: string | null | undefined;
  shortDescription_exists?: boolean | null | undefined;
  shortDescription_in?: Array<string | null | undefined> | null | undefined;
  shortDescription_not?: string | null | undefined;
  shortDescription_not_contains?: string | null | undefined;
  shortDescription_not_in?: Array<string | null | undefined> | null | undefined;
  slug?: string | null | undefined;
  slug_contains?: string | null | undefined;
  slug_exists?: boolean | null | undefined;
  slug_in?: Array<string | null | undefined> | null | undefined;
  slug_not?: string | null | undefined;
  slug_not_contains?: string | null | undefined;
  slug_not_in?: Array<string | null | undefined> | null | undefined;
  sys?: SysFilter | null | undefined;
  title?: string | null | undefined;
  title_contains?: string | null | undefined;
  title_exists?: boolean | null | undefined;
  title_in?: Array<string | null | undefined> | null | undefined;
  title_not?: string | null | undefined;
  title_not_contains?: string | null | undefined;
  title_not_in?: Array<string | null | undefined> | null | undefined;
};

export type AuthorFieldsFragment = {
  __typename: "ComponentAuthor";
  name: string | null;
  profession: string | null;
  sys: { id: string };
  avatar: ImageFieldsFragment | null;
};

export type ComponentAlertFieldsFragment = {
  __typename: "ComponentAlert";
  internalName: string | null;
  title: string | null;
  type: string | null;
  severity: string | null;
  dismissible: boolean | null;
  audience: string | null;
  startAt: string | null;
  endAt: string | null;
  active: boolean | null;
  sys: { id: string };
  body: { json: Document } | null;
  link: ButtonFieldsFragment | null;
};

export type ActiveAlertsQueryVariables = Exact<{
  preview?: boolean | null | undefined;
  now: string;
  locale?: string | null | undefined;
  audience?: Array<string | null | undefined> | string | null | undefined;
}>;

export type ActiveAlertsQuery = {
  componentAlertCollection: { items: Array<ComponentAlertFieldsFragment | null> } | null;
};

export type ComponentEmailFieldsFragment = {
  __typename: "ComponentEmail";
  internalName: string | null;
  availableVariables: string | null;
  preview: string | null;
  sys: { id: string; publishedAt: string | null; environmentId: string };
  content: {
    json: Document;
    links: { entries: { block: Array<ButtonFieldsFragment | Record<PropertyKey, never> | null> } };
  } | null;
};

export type ComponentEmailByNameQueryVariables = Exact<{
  internalName: string;
}>;

export type ComponentEmailByNameQuery = {
  componentEmailCollection: { items: Array<ComponentEmailFieldsFragment | null> } | null;
};

export type FooterFieldsFragment = {
  __typename: "Footer";
  internalName: string | null;
  brand: string | null;
  title: string | null;
  badge: string | null;
  menuTitle: string | null;
  supportTitle: string | null;
  copyright: string | null;
  sys: { id: string; publishedAt: string | null; environmentId: string };
  menuButtonsCollection: { items: Array<ButtonFieldsFragment | null> } | null;
  supportButtonsCollection: { items: Array<ButtonFieldsFragment | null> } | null;
};

export type ButtonFieldsFragment = {
  __typename: "ComponentButton";
  label: string | null;
  url: string | null;
  sys: { id: string; publishedAt: string | null; environmentId: string };
};

export type FooterQueryVariables = Exact<{
  locale?: string | null | undefined;
  preview?: boolean | null | undefined;
}>;

export type FooterQuery = {
  footerCollection: { items: Array<FooterFieldsFragment | null> } | null;
};

export type ImageFieldsFragment = {
  __typename: "Asset";
  title: string | null;
  description: string | null;
  width: number | null;
  height: number | null;
  url: string | null;
  contentType: string | null;
  sys: { id: string };
};

export type LandingMetadataFieldsFragment = {
  __typename: "LandingMetadata";
  internalName: string | null;
  title: string | null;
  description: string | null;
  sys: { id: string; publishedAt: string | null; environmentId: string };
};

export type LandingMetadataQueryVariables = Exact<{
  locale?: string | null | undefined;
  preview?: boolean | null | undefined;
}>;

export type LandingMetadataQuery = {
  landingMetadataCollection: { items: Array<LandingMetadataFieldsFragment | null> } | null;
};

export type LoginPhotosQueryVariables = Exact<{
  locale?: string | null | undefined;
  preview?: boolean | null | undefined;
}>;

export type LoginPhotosQuery = {
  landingMetadataCollection: {
    items: Array<{
      loginPhotosCollection: { items: Array<ImageFieldsFragment | null> } | null;
    } | null>;
  } | null;
};

export type PageBlogQueryVariables = Exact<{
  locale?: string | null | undefined;
  preview?: boolean | null | undefined;
  limit?: number | null | undefined;
  order?: Array<PageBlogPostOrder | null | undefined> | PageBlogPostOrder | null | undefined;
  where?: PageBlogPostFilter | null | undefined;
}>;

export type PageBlogQuery = {
  pageLandingCollection: { items: Array<PageLandingFieldsFragment | null> } | null;
  pageBlogPostCollection: { items: Array<ReferencePageBlogPostFieldsFragment | null> } | null;
};

export type PageBlogDetailQueryVariables = Exact<{
  slug: string;
  locale?: string | null | undefined;
  preview?: boolean | null | undefined;
}>;

export type PageBlogDetailQuery = {
  pageBlogPostCollection: { items: Array<PageBlogPostFieldsFragment | null> } | null;
  pageLandingCollection: { items: Array<PageLandingFieldsFragment | null> } | null;
};

export type ReferencePageBlogPostFieldsFragment = {
  __typename: "PageBlogPost";
  slug: string | null;
  publishedDate: string | null;
  title: string | null;
  shortDescription: string | null;
  sys: { id: string; spaceId: string };
  author: AuthorFieldsFragment | null;
  featuredImage: ImageFieldsFragment | null;
};

export type PageBlogPostFieldsFragment = {
  __typename: "PageBlogPost";
  internalName: string | null;
  slug: string | null;
  publishedDate: string | null;
  title: string | null;
  shortDescription: string | null;
  sys: { id: string; spaceId: string };
  seoFields: SeoFieldsFragment | null;
  author: AuthorFieldsFragment | null;
  featuredImage: ImageFieldsFragment | null;
  content: {
    json: Document;
    links: {
      entries: { block: Array<RichImageFieldsFragment | Record<PropertyKey, never> | null> };
    };
  } | null;
  relatedBlogPostsCollection: { items: Array<ReferencePageBlogPostFieldsFragment | null> } | null;
};

export type PageBlogPostQueryVariables = Exact<{
  slug: string;
  locale?: string | null | undefined;
  preview?: boolean | null | undefined;
}>;

export type PageBlogPostQuery = {
  pageBlogPostCollection: { items: Array<PageBlogPostFieldsFragment | null> } | null;
};

export type PageBlogPostCollectionQueryVariables = Exact<{
  locale?: string | null | undefined;
  preview?: boolean | null | undefined;
  limit?: number | null | undefined;
  order?: Array<PageBlogPostOrder | null | undefined> | PageBlogPostOrder | null | undefined;
  where?: PageBlogPostFilter | null | undefined;
}>;

export type PageBlogPostCollectionQuery = {
  pageBlogPostCollection: { items: Array<PageBlogPostFieldsFragment | null> } | null;
};

export type PageCookiePolicyFieldsFragment = {
  __typename: "PageCookiePolicy";
  pageTitle: string | null;
  pageDescription: string | null;
  internalName: string | null;
  title: string | null;
  sys: { id: string; publishedAt: string | null; environmentId: string };
  content: {
    json: Document;
    links: {
      entries: { block: Array<RichImageFieldsFragment | Record<PropertyKey, never> | null> };
    };
  } | null;
};

export type PageCookiePolicyQueryVariables = Exact<{
  locale?: string | null | undefined;
  preview?: boolean | null | undefined;
}>;

export type PageCookiePolicyQuery = {
  pageCookiePolicyCollection: { items: Array<PageCookiePolicyFieldsFragment | null> } | null;
};

export type FaqQuestionFieldsFragment = {
  __typename: "ComponentFaqQuestion";
  question: string | null;
  sys: { id: string; publishedAt: string | null; environmentId: string };
  answer: { json: Document } | null;
};

export type PageFaqFieldsFragment = {
  __typename: "PageFaq";
  pageTitle: string | null;
  pageDescription: string | null;
  internalName: string | null;
  title: string | null;
  intro: string | null;
  openingPhotoAlt: string | null;
  sys: { id: string; publishedAt: string | null; environmentId: string };
  openingPhoto: ImageFieldsFragment | null;
  questionsCollection: { items: Array<FaqQuestionFieldsFragment | null> } | null;
};

export type PageFaqQueryVariables = Exact<{
  locale?: string | null | undefined;
  preview?: boolean | null | undefined;
}>;

export type PageFaqQuery = {
  pageFaqCollection: { items: Array<PageFaqFieldsFragment | null> } | null;
};

export type PageForceUpdateFieldsFragment = {
  __typename: "PageForceUpdate";
  internalName: string | null;
  title: string | null;
  minVersion: string | null;
  effectiveAt: string | null;
  active: boolean | null;
  sys: { id: string };
  body: { json: Document } | null;
  updateCta: ButtonFieldsFragment | null;
};

export type PageForceUpdateQueryVariables = Exact<{
  preview?: boolean | null | undefined;
  locale?: string | null | undefined;
}>;

export type PageForceUpdateQuery = {
  pageForceUpdateCollection: { items: Array<PageForceUpdateFieldsFragment | null> } | null;
};

export type PageHomeQueryVariables = Exact<{
  locale?: string | null | undefined;
  preview?: boolean | null | undefined;
}>;

export type PageHomeQuery = {
  pageHomeHeroCollection: { items: Array<PageHomeHeroFieldsFragment | null> } | null;
  pageHomeMissionCollection: { items: Array<PageHomeMissionFieldsFragment | null> } | null;
  pageHomeFeaturesCollection: { items: Array<PageHomeFeaturesFieldsFragment | null> } | null;
  pageHomePartnersCollection: { items: Array<PageHomePartnersFieldsFragment | null> } | null;
  footerCollection: { items: Array<FooterFieldsFragment | null> } | null;
  landingMetadataCollection: { items: Array<LandingMetadataFieldsFragment | null> } | null;
};

export type PageHomeFeaturesFieldsFragment = {
  __typename: "PageHomeFeatures";
  internalName: string | null;
  title: string | null;
  subtitle: string | null;
  sys: { id: string; publishedAt: string | null; environmentId: string };
  featuresCollection: { items: Array<FeatureFieldsFragment | null> } | null;
  image: ImageFieldsFragment | null;
};

export type FeatureFieldsFragment = {
  __typename: "ComponentFeature";
  title: string | null;
  subtitle: string | null;
  sys: { id: string; publishedAt: string | null; environmentId: string };
  icon: ImageFieldsFragment | null;
};

export type PageHomeFeaturesQueryVariables = Exact<{
  locale?: string | null | undefined;
  preview?: boolean | null | undefined;
}>;

export type PageHomeFeaturesQuery = {
  pageHomeFeaturesCollection: { items: Array<PageHomeFeaturesFieldsFragment | null> } | null;
};

export type PageHomeHeroFieldsFragment = {
  __typename: "PageHomeHero";
  internalName: string | null;
  badge: string | null;
  title: string | null;
  subtitle: string | null;
  sys: { id: string; publishedAt: string | null; environmentId: string };
  buttonsCollection: { items: Array<ButtonFieldsFragment | null> } | null;
  image: {
    url: string | null;
    title: string | null;
    sys: { id: string; publishedAt: string | null; environmentId: string };
  } | null;
};

export type PageHomeHeroQueryVariables = Exact<{
  locale?: string | null | undefined;
  preview?: boolean | null | undefined;
}>;

export type PageHomeHeroQuery = {
  pageHomeHeroCollection: { items: Array<PageHomeHeroFieldsFragment | null> } | null;
};

export type PageHomeMissionFieldsFragment = {
  __typename: "PageHomeMission";
  internalName: string | null;
  title: string | null;
  subtitle: string | null;
  sys: { id: string; publishedAt: string | null; environmentId: string };
  about: {
    json: Document;
    links: {
      entries: { block: Array<RichImageFieldsFragment | Record<PropertyKey, never> | null> };
    };
  } | null;
  mission: {
    json: Document;
    links: {
      entries: { block: Array<RichImageFieldsFragment | Record<PropertyKey, never> | null> };
    };
  } | null;
  image: {
    url: string | null;
    title: string | null;
    sys: { id: string; publishedAt: string | null; environmentId: string };
  } | null;
  imagesCollection: { items: Array<ImageFieldsFragment | null> } | null;
};

export type PageHomeMissionQueryVariables = Exact<{
  locale?: string | null | undefined;
  preview?: boolean | null | undefined;
}>;

export type PageHomeMissionQuery = {
  pageHomeMissionCollection: { items: Array<PageHomeMissionFieldsFragment | null> } | null;
};

export type PageHomePartnersFieldsFragment = {
  __typename: "PageHomePartners";
  title: string | null;
  subtitle: string | null;
  sys: { id: string; publishedAt: string | null; environmentId: string };
  partnersCollection: { items: Array<PartnerFieldsFragment | null> } | null;
  imagesCollection: { items: Array<ImageFieldsFragment | null> } | null;
};

export type PartnerFieldsFragment = {
  __typename: "ComponentPartner";
  subtitle: string | null;
  url: string | null;
  sys: { id: string; publishedAt: string | null; environmentId: string };
  logo: ImageFieldsFragment | null;
};

export type PageHomePartnersQueryVariables = Exact<{
  locale?: string | null | undefined;
  preview?: boolean | null | undefined;
}>;

export type PageHomePartnersQuery = {
  pageHomePartnersCollection: { items: Array<PageHomePartnersFieldsFragment | null> } | null;
};

export type PageLandingFieldsFragment = {
  __typename: "PageLanding";
  internalName: string | null;
  openingPhotoAlt: string | null;
  sys: { id: string; spaceId: string };
  seoFields: SeoFieldsFragment | null;
  featuredBlogPost: ReferencePageBlogPostFieldsFragment | null;
  openingPhoto: ImageFieldsFragment | null;
};

export type PageLandingQueryVariables = Exact<{
  locale?: string | null | undefined;
  preview?: boolean | null | undefined;
}>;

export type PageLandingQuery = {
  pageLandingCollection: { items: Array<PageLandingFieldsFragment | null> } | null;
};

export type PageLandingCollectionQueryVariables = Exact<{
  locale?: string | null | undefined;
  preview?: boolean | null | undefined;
}>;

export type PageLandingCollectionQuery = {
  pageLandingCollection: { items: Array<PageLandingFieldsFragment | null> } | null;
};

export type PagePoliciesFieldsFragment = {
  __typename: "PagePolicies";
  pageTitle: string | null;
  pageDescription: string | null;
  internalName: string | null;
  title: string | null;
  sys: { id: string; publishedAt: string | null; environmentId: string };
  content: {
    json: Document;
    links: {
      entries: { block: Array<RichImageFieldsFragment | Record<PropertyKey, never> | null> };
    };
  } | null;
};

export type PagePoliciesQueryVariables = Exact<{
  locale?: string | null | undefined;
  preview?: boolean | null | undefined;
}>;

export type PagePoliciesQuery = {
  pagePoliciesCollection: { items: Array<PagePoliciesFieldsFragment | null> } | null;
};

export type PageTermsAndConditionsFieldsFragment = {
  __typename: "PageTermsAndConditions";
  pageTitle: string | null;
  pageDescription: string | null;
  internalName: string | null;
  title: string | null;
  sys: { id: string; publishedAt: string | null; environmentId: string };
  content: {
    json: Document;
    links: {
      entries: { block: Array<RichImageFieldsFragment | Record<PropertyKey, never> | null> };
    };
  } | null;
};

export type PageTermsAndConditionsQueryVariables = Exact<{
  locale?: string | null | undefined;
  preview?: boolean | null | undefined;
  useFallbackLocale?: boolean | null | undefined;
}>;

export type PageTermsAndConditionsQuery = {
  pageTermsAndConditionsCollection: {
    items: Array<PageTermsAndConditionsFieldsFragment | null>;
  } | null;
};

export type PublicNavigationQueryVariables = Exact<{
  locale?: string | null | undefined;
  preview?: boolean | null | undefined;
}>;

export type PublicNavigationQuery = {
  footerCollection: {
    items: Array<{
      navigationButtonsCollection: { items: Array<ButtonFieldsFragment | null> } | null;
    } | null>;
  } | null;
};

export type PublicAssistantFieldsFragment = {
  __typename: "PageHomeFeatures";
  sys: { id: string };
  assistantPage:
    | ({
        partsCollection: { items: Array<PublicFeatureFieldsFragment | null> } | null;
      } & PublicFeatureFieldsFragment)
    | null;
  assistantSeo: SeoFieldsFragment | null;
};

export type PublicAssistantQueryVariables = Exact<{
  locale?: string | null | undefined;
  preview?: boolean | null | undefined;
}>;

export type PublicAssistantQuery = {
  pageHomeFeaturesCollection: { items: Array<PublicAssistantFieldsFragment | null> } | null;
};

export type PublicFeatureFieldsFragment = {
  __typename: "ComponentFeature";
  title: string | null;
  subtitle: string | null;
  imageAlt: string | null;
  imageFocus: string | null;
  plot: string | null;
  caption: string | null;
  limits: string | null;
  sys: { id: string };
  text: { json: Document } | null;
  image: ImageFieldsFragment | null;
  link: ButtonFieldsFragment | null;
};

export type PublicHeroFieldsFragment = {
  __typename: "PageHomeHero";
  headline: string | null;
  intro: string | null;
  openingText: string | null;
  openingPlaysByItself: boolean | null;
  openingPhotoAlt: string | null;
  sys: { id: string };
  primaryButton: ButtonFieldsFragment | null;
  setupLink: ButtonFieldsFragment | null;
  openingPhoto: ImageFieldsFragment | null;
};

export type PublicHomeSectionsFieldsFragment = {
  __typename: "PageHomeFeatures";
  sys: { id: string };
  sectionsCollection: { items: Array<PublicFeatureFieldsFragment | null> } | null;
  featuredPlot: PublicFeatureFieldsFragment | null;
  assistantTeaser: PublicFeatureFieldsFragment | null;
  institute: PublicFeatureFieldsFragment | null;
};

export type PublicHomeQueryVariables = Exact<{
  locale?: string | null | undefined;
  preview?: boolean | null | undefined;
}>;

export type PublicHomeQuery = {
  pageHomeHeroCollection: { items: Array<PublicHeroFieldsFragment | null> } | null;
  pageHomeFeaturesCollection: { items: Array<PublicHomeSectionsFieldsFragment | null> } | null;
  pageHomePartnersCollection: { items: Array<PageHomePartnersFieldsFragment | null> } | null;
  footerCollection: { items: Array<FooterFieldsFragment | null> } | null;
  landingMetadataCollection: { items: Array<LandingMetadataFieldsFragment | null> } | null;
};

export type PublicPlotsFieldsFragment = {
  __typename: "PageHomeFeatures";
  plotsTitle: string | null;
  plotsIntro: string | null;
  plotsImageAlt: string | null;
  sys: { id: string };
  plotsImage: ImageFieldsFragment | null;
  plotsCollection: { items: Array<PublicFeatureFieldsFragment | null> } | null;
  featuredExperimentsCollection: { items: Array<PublicFeatureFieldsFragment | null> } | null;
  plotsSeo: SeoFieldsFragment | null;
};

export type PublicPlotsQueryVariables = Exact<{
  locale?: string | null | undefined;
  preview?: boolean | null | undefined;
}>;

export type PublicPlotsQuery = {
  pageHomeFeaturesCollection: { items: Array<PublicPlotsFieldsFragment | null> } | null;
};

export type ProductFeatureFieldsFragment = {
  anchor: string | null;
  imageDark: ImageFieldsFragment | null;
  imageNarrow: ImageFieldsFragment | null;
  imageNarrowDark: ImageFieldsFragment | null;
} & PublicFeatureFieldsFragment;

export type PublicHomeProductFieldsFragment = {
  __typename: "PageHomeFeatures";
  sys: { id: string };
  product:
    | ({
        partsCollection: { items: Array<ProductFeatureFieldsFragment | null> } | null;
      } & ProductFeatureFieldsFragment)
    | null;
  sectionsCollection: {
    items: Array<
      | ({
          partsCollection: { items: Array<ProductFeatureFieldsFragment | null> } | null;
        } & ProductFeatureFieldsFragment)
      | null
    >;
  } | null;
  worksWith:
    | ({
        partsCollection: { items: Array<ProductFeatureFieldsFragment | null> } | null;
      } & ProductFeatureFieldsFragment)
    | null;
  featuredExperimentsCollection: { items: Array<PublicFeatureFieldsFragment | null> } | null;
  start:
    | ({
        partsCollection: { items: Array<ProductFeatureFieldsFragment | null> } | null;
      } & ProductFeatureFieldsFragment)
    | null;
  startQuestionsCollection: { items: Array<FaqQuestionFieldsFragment | null> } | null;
};

export type PublicProductFieldsFragment = {
  __typename: "PageHomeFeatures";
  sys: { id: string };
  productPage:
    | ({
        partsCollection: {
          items: Array<
            | ({
                partsCollection: { items: Array<ProductFeatureFieldsFragment | null> } | null;
              } & ProductFeatureFieldsFragment)
            | null
          >;
        } | null;
      } & ProductFeatureFieldsFragment)
    | null;
  productSeo: SeoFieldsFragment | null;
};

export type PublicHomeProductQueryVariables = Exact<{
  locale?: string | null | undefined;
  preview?: boolean | null | undefined;
}>;

export type PublicHomeProductQuery = {
  pageHomeFeaturesCollection: { items: Array<PublicHomeProductFieldsFragment | null> } | null;
};

export type PublicProductQueryVariables = Exact<{
  locale?: string | null | undefined;
  preview?: boolean | null | undefined;
}>;

export type PublicProductQuery = {
  pageHomeFeaturesCollection: { items: Array<PublicProductFieldsFragment | null> } | null;
};

export type ComponentReleaseNoteFieldsFragment = {
  __typename: "ComponentReleaseNote";
  slug: string | null;
  title: string | null;
  summary: string | null;
  category: string | null;
  surfaces: string | null;
  publishedAt: string | null;
  active: boolean | null;
  sys: { id: string };
  body: { json: Document } | null;
  media: ImageFieldsFragment | null;
  cta: ButtonFieldsFragment | null;
  seoFields: SeoFieldsFragment | null;
};

export type ComponentReleaseNoteDetailFieldsFragment = {
  body: {
    links: {
      entries: { block: Array<RichImageFieldsFragment | Record<PropertyKey, never> | null> };
    };
  } | null;
} & ComponentReleaseNoteFieldsFragment;

export type ActiveReleaseNotesQueryVariables = Exact<{
  preview?: boolean | null | undefined;
  now: string;
  locale?: string | null | undefined;
  surfaces?: Array<string | null | undefined> | string | null | undefined;
}>;

export type ActiveReleaseNotesQuery = {
  componentReleaseNoteCollection: {
    items: Array<ComponentReleaseNoteFieldsFragment | null>;
  } | null;
};

export type AllReleaseNotesQueryVariables = Exact<{
  preview?: boolean | null | undefined;
  now: string;
  locale?: string | null | undefined;
  limit?: number | null | undefined;
  skip?: number | null | undefined;
}>;

export type AllReleaseNotesQuery = {
  componentReleaseNoteCollection: {
    total: number;
    items: Array<ComponentReleaseNoteFieldsFragment | null>;
  } | null;
};

export type ReleaseNoteBySlugQueryVariables = Exact<{
  slug: string;
  locale?: string | null | undefined;
  preview?: boolean | null | undefined;
}>;

export type ReleaseNoteBySlugQuery = {
  componentReleaseNoteCollection: {
    items: Array<ComponentReleaseNoteDetailFieldsFragment | null>;
  } | null;
};

export type ReleasesPhotoQueryVariables = Exact<{
  locale?: string | null | undefined;
  preview?: boolean | null | undefined;
}>;

export type ReleasesPhotoQuery = {
  landingMetadataCollection: {
    items: Array<{
      releasesPhotoAlt: string | null;
      releasesPhoto: ImageFieldsFragment | null;
    } | null>;
  } | null;
};

export type RichImageFieldsFragment = {
  __typename: "ComponentRichImage";
  internalName: string | null;
  caption: string | null;
  fullWidth: boolean | null;
  sys: { id: string };
  image: ImageFieldsFragment | null;
};

export type SeoFieldsFragment = {
  __typename: "ComponentSeo";
  pageTitle: string | null;
  pageDescription: string | null;
  canonicalUrl: string | null;
  nofollow: boolean | null;
  noindex: boolean | null;
  shareImagesCollection: { items: Array<ImageFieldsFragment | null> } | null;
};

export type SitemapPagesFieldsFragment = {
  pageBlogPostCollection: {
    total: number;
    items: Array<{ slug: string | null; sys: { publishedAt: string | null } } | null>;
  } | null;
};

export type SitemapPagesQueryVariables = Exact<{
  locale: string;
  limit?: number | null | undefined;
  skip?: number | null | undefined;
}>;

export type SitemapPagesQuery = SitemapPagesFieldsFragment;

export const ButtonFieldsFragmentDoc = gql`
  fragment ButtonFields on ComponentButton {
    __typename
    sys {
      id
      publishedAt
      environmentId
    }
    label
    url
  }
`;
export const ComponentAlertFieldsFragmentDoc = gql`
  fragment ComponentAlertFields on ComponentAlert {
    __typename
    sys {
      id
    }
    internalName
    title
    body {
      json
    }
    type
    severity
    dismissible
    link {
      ...ButtonFields
    }
    audience
    startAt
    endAt
    active
  }
`;
export const ComponentEmailFieldsFragmentDoc = gql`
  fragment ComponentEmailFields on ComponentEmail {
    __typename
    sys {
      id
      publishedAt
      environmentId
    }
    internalName
    availableVariables
    preview
    content {
      json
      links {
        entries {
          block {
            ...ButtonFields
          }
        }
      }
    }
  }
`;
export const FooterFieldsFragmentDoc = gql`
  fragment FooterFields on Footer {
    __typename
    sys {
      id
      publishedAt
      environmentId
    }
    internalName
    brand
    title
    badge
    menuTitle
    supportTitle
    copyright
    menuButtonsCollection {
      items {
        ...ButtonFields
      }
    }
    supportButtonsCollection {
      items {
        ...ButtonFields
      }
    }
  }
`;
export const LandingMetadataFieldsFragmentDoc = gql`
  fragment LandingMetadataFields on LandingMetadata {
    __typename
    sys {
      id
      publishedAt
      environmentId
    }
    internalName
    title
    description
  }
`;
export const ImageFieldsFragmentDoc = gql`
  fragment ImageFields on Asset {
    __typename
    sys {
      id
    }
    title
    description
    width
    height
    url
    contentType
  }
`;
export const SeoFieldsFragmentDoc = gql`
  fragment SeoFields on ComponentSeo {
    __typename
    pageTitle
    pageDescription
    canonicalUrl
    nofollow
    noindex
    shareImagesCollection(limit: 3, locale: $locale) {
      items {
        ...ImageFields
      }
    }
  }
`;
export const AuthorFieldsFragmentDoc = gql`
  fragment AuthorFields on ComponentAuthor {
    __typename
    sys {
      id
    }
    name
    profession
    avatar {
      ...ImageFields
    }
  }
`;
export const RichImageFieldsFragmentDoc = gql`
  fragment RichImageFields on ComponentRichImage {
    __typename
    internalName
    sys {
      id
    }
    image {
      ...ImageFields
    }
    caption
    fullWidth
  }
`;
export const ReferencePageBlogPostFieldsFragmentDoc = gql`
  fragment ReferencePageBlogPostFields on PageBlogPost {
    __typename
    sys {
      id
      spaceId
    }
    slug
    author {
      ...AuthorFields
    }
    publishedDate
    title
    shortDescription
    featuredImage {
      ...ImageFields
    }
  }
`;
export const PageBlogPostFieldsFragmentDoc = gql`
  fragment PageBlogPostFields on PageBlogPost {
    __typename
    sys {
      id
      spaceId
    }
    internalName
    seoFields {
      ...SeoFields
    }
    slug
    author {
      ...AuthorFields
    }
    publishedDate
    title
    shortDescription
    featuredImage {
      ...ImageFields
    }
    content {
      json
      links {
        entries {
          block {
            ...RichImageFields
          }
        }
      }
    }
    relatedBlogPostsCollection(limit: 2) {
      items {
        ...ReferencePageBlogPostFields
      }
    }
  }
`;
export const PageCookiePolicyFieldsFragmentDoc = gql`
  fragment PageCookiePolicyFields on PageCookiePolicy {
    __typename
    sys {
      id
      publishedAt
      environmentId
    }
    pageTitle
    pageDescription
    internalName
    title
    content {
      json
      links {
        entries {
          block {
            ...RichImageFields
          }
        }
      }
    }
  }
`;
export const FaqQuestionFieldsFragmentDoc = gql`
  fragment FaqQuestionFields on ComponentFaqQuestion {
    __typename
    sys {
      id
      publishedAt
      environmentId
    }
    question
    answer {
      json
    }
  }
`;
export const PageFaqFieldsFragmentDoc = gql`
  fragment PageFaqFields on PageFaq {
    __typename
    sys {
      id
      publishedAt
      environmentId
    }
    pageTitle
    pageDescription
    internalName
    title
    intro
    openingPhoto {
      ...ImageFields
    }
    openingPhotoAlt
    questionsCollection {
      items {
        ...FaqQuestionFields
      }
    }
  }
`;
export const PageForceUpdateFieldsFragmentDoc = gql`
  fragment PageForceUpdateFields on PageForceUpdate {
    __typename
    sys {
      id
    }
    internalName
    title
    body {
      json
    }
    updateCta {
      ...ButtonFields
    }
    minVersion
    effectiveAt
    active
  }
`;
export const FeatureFieldsFragmentDoc = gql`
  fragment FeatureFields on ComponentFeature {
    __typename
    sys {
      id
      publishedAt
      environmentId
    }
    title
    subtitle
    icon {
      ...ImageFields
    }
  }
`;
export const PageHomeFeaturesFieldsFragmentDoc = gql`
  fragment PageHomeFeaturesFields on PageHomeFeatures {
    __typename
    sys {
      id
      publishedAt
      environmentId
    }
    internalName
    title
    subtitle
    featuresCollection {
      items {
        ...FeatureFields
      }
    }
    image {
      ...ImageFields
    }
  }
`;
export const PageHomeHeroFieldsFragmentDoc = gql`
  fragment PageHomeHeroFields on PageHomeHero {
    __typename
    sys {
      id
      publishedAt
      environmentId
    }
    internalName
    badge
    title
    subtitle
    buttonsCollection {
      items {
        ...ButtonFields
      }
    }
    image {
      url
      title
      sys {
        id
        publishedAt
        environmentId
      }
    }
  }
`;
export const PageHomeMissionFieldsFragmentDoc = gql`
  fragment PageHomeMissionFields on PageHomeMission {
    __typename
    sys {
      id
      publishedAt
      environmentId
    }
    internalName
    title
    about {
      json
      links {
        entries {
          block {
            ...RichImageFields
          }
        }
      }
    }
    subtitle
    mission {
      json
      links {
        entries {
          block {
            ...RichImageFields
          }
        }
      }
    }
    image {
      url
      title
      sys {
        id
        publishedAt
        environmentId
      }
    }
    imagesCollection {
      items {
        ...ImageFields
      }
    }
  }
`;
export const PartnerFieldsFragmentDoc = gql`
  fragment PartnerFields on ComponentPartner {
    __typename
    sys {
      id
      publishedAt
      environmentId
    }
    logo {
      ...ImageFields
    }
    subtitle
    url
  }
`;
export const PageHomePartnersFieldsFragmentDoc = gql`
  fragment PageHomePartnersFields on PageHomePartners {
    __typename
    sys {
      id
      publishedAt
      environmentId
    }
    title
    subtitle
    partnersCollection {
      items {
        ...PartnerFields
      }
    }
    imagesCollection {
      items {
        ...ImageFields
      }
    }
  }
`;
export const PageLandingFieldsFragmentDoc = gql`
  fragment PageLandingFields on PageLanding {
    __typename
    sys {
      id
      spaceId
    }
    internalName
    seoFields {
      ...SeoFields
    }
    featuredBlogPost {
      ...ReferencePageBlogPostFields
    }
    openingPhoto {
      ...ImageFields
    }
    openingPhotoAlt
  }
`;
export const PagePoliciesFieldsFragmentDoc = gql`
  fragment PagePoliciesFields on PagePolicies {
    __typename
    sys {
      id
      publishedAt
      environmentId
    }
    pageTitle
    pageDescription
    internalName
    title
    content {
      json
      links {
        entries {
          block {
            ...RichImageFields
          }
        }
      }
    }
  }
`;
export const PageTermsAndConditionsFieldsFragmentDoc = gql`
  fragment PageTermsAndConditionsFields on PageTermsAndConditions {
    __typename
    sys {
      id
      publishedAt
      environmentId
    }
    pageTitle
    pageDescription
    internalName
    title
    content {
      json
      links {
        entries {
          block {
            ...RichImageFields
          }
        }
      }
    }
  }
`;
export const PublicFeatureFieldsFragmentDoc = gql`
  fragment PublicFeatureFields on ComponentFeature {
    __typename
    sys {
      id
    }
    title
    subtitle
    text {
      json
    }
    image {
      ...ImageFields
    }
    imageAlt
    imageFocus
    link {
      ...ButtonFields
    }
    plot
    caption
    limits
  }
`;
export const PublicAssistantFieldsFragmentDoc = gql`
  fragment PublicAssistantFields on PageHomeFeatures {
    __typename
    sys {
      id
    }
    assistantPage {
      ...PublicFeatureFields
      partsCollection(limit: 12) {
        items {
          ...PublicFeatureFields
        }
      }
    }
    assistantSeo {
      ...SeoFields
    }
  }
`;
export const PublicHeroFieldsFragmentDoc = gql`
  fragment PublicHeroFields on PageHomeHero {
    __typename
    sys {
      id
    }
    headline
    intro
    primaryButton {
      ...ButtonFields
    }
    setupLink {
      ...ButtonFields
    }
    openingText
    openingPlaysByItself
    openingPhoto {
      ...ImageFields
    }
    openingPhotoAlt
  }
`;
export const PublicHomeSectionsFieldsFragmentDoc = gql`
  fragment PublicHomeSectionsFields on PageHomeFeatures {
    __typename
    sys {
      id
    }
    sectionsCollection(limit: 6) {
      items {
        ...PublicFeatureFields
      }
    }
    featuredPlot {
      ...PublicFeatureFields
    }
    assistantTeaser {
      ...PublicFeatureFields
    }
    institute {
      ...PublicFeatureFields
    }
  }
`;
export const PublicPlotsFieldsFragmentDoc = gql`
  fragment PublicPlotsFields on PageHomeFeatures {
    __typename
    sys {
      id
    }
    plotsTitle
    plotsIntro
    plotsImage {
      ...ImageFields
    }
    plotsImageAlt
    plotsCollection(limit: 12) {
      items {
        ...PublicFeatureFields
      }
    }
    featuredExperimentsCollection(limit: 6) {
      items {
        ...PublicFeatureFields
      }
    }
    plotsSeo {
      ...SeoFields
    }
  }
`;
export const ProductFeatureFieldsFragmentDoc = gql`
  fragment ProductFeatureFields on ComponentFeature {
    ...PublicFeatureFields
    anchor
    imageDark {
      ...ImageFields
    }
    imageNarrow {
      ...ImageFields
    }
    imageNarrowDark {
      ...ImageFields
    }
  }
`;
export const PublicHomeProductFieldsFragmentDoc = gql`
  fragment PublicHomeProductFields on PageHomeFeatures {
    __typename
    sys {
      id
    }
    product {
      ...ProductFeatureFields
      partsCollection(limit: 1) {
        items {
          ...ProductFeatureFields
        }
      }
    }
    sectionsCollection(limit: 6) {
      items {
        ...ProductFeatureFields
        partsCollection(limit: 1) {
          items {
            ...ProductFeatureFields
          }
        }
      }
    }
    worksWith {
      ...ProductFeatureFields
      partsCollection(limit: 6) {
        items {
          ...ProductFeatureFields
        }
      }
    }
    featuredExperimentsCollection(limit: 3) {
      items {
        ...PublicFeatureFields
      }
    }
    start {
      ...ProductFeatureFields
      partsCollection(limit: 4) {
        items {
          ...ProductFeatureFields
        }
      }
    }
    startQuestionsCollection(limit: 4) {
      items {
        ...FaqQuestionFields
      }
    }
  }
`;
export const PublicProductFieldsFragmentDoc = gql`
  fragment PublicProductFields on PageHomeFeatures {
    __typename
    sys {
      id
    }
    productPage {
      ...ProductFeatureFields
      partsCollection(limit: 8) {
        items {
          ...ProductFeatureFields
          partsCollection(limit: 6) {
            items {
              ...ProductFeatureFields
            }
          }
        }
      }
    }
    productSeo {
      ...SeoFields
    }
  }
`;
export const ComponentReleaseNoteFieldsFragmentDoc = gql`
  fragment ComponentReleaseNoteFields on ComponentReleaseNote {
    __typename
    sys {
      id
    }
    slug
    title
    summary
    body {
      json
    }
    media {
      ...ImageFields
    }
    category
    surfaces
    publishedAt
    cta {
      ...ButtonFields
    }
    seoFields {
      ...SeoFields
    }
    active
  }
`;
export const ComponentReleaseNoteDetailFieldsFragmentDoc = gql`
  fragment ComponentReleaseNoteDetailFields on ComponentReleaseNote {
    ...ComponentReleaseNoteFields
    body {
      links {
        entries {
          block {
            ...RichImageFields
          }
        }
      }
    }
  }
`;
export const SitemapPagesFieldsFragmentDoc = gql`
  fragment sitemapPagesFields on Query {
    pageBlogPostCollection(limit: $limit, skip: $skip, locale: $locale) {
      total
      items {
        slug
        sys {
          publishedAt
        }
      }
    }
  }
`;
export const ActiveAlertsDocument = gql`
  query activeAlerts($preview: Boolean, $now: DateTime!, $locale: String, $audience: [String]) {
    componentAlertCollection(
      preview: $preview
      locale: $locale
      where: {
        active: true
        audience_in: $audience
        startAt_lte: $now
        OR: [{ endAt_gt: $now }, { endAt_exists: false }]
      }
    ) {
      items {
        ...ComponentAlertFields
      }
    }
  }
  ${ComponentAlertFieldsFragmentDoc}
  ${ButtonFieldsFragmentDoc}
`;
export const ComponentEmailByNameDocument = gql`
  query componentEmailByName($internalName: String!) {
    componentEmailCollection(limit: 1, where: { internalName: $internalName }) {
      items {
        ...ComponentEmailFields
      }
    }
  }
  ${ComponentEmailFieldsFragmentDoc}
  ${ButtonFieldsFragmentDoc}
`;
export const FooterDocument = gql`
  query footer($locale: String, $preview: Boolean) {
    footerCollection(limit: 1, locale: $locale, preview: $preview) {
      items {
        ...FooterFields
      }
    }
  }
  ${FooterFieldsFragmentDoc}
  ${ButtonFieldsFragmentDoc}
`;
export const LandingMetadataDocument = gql`
  query landingMetadata($locale: String, $preview: Boolean) {
    landingMetadataCollection(limit: 1, locale: $locale, preview: $preview) {
      items {
        ...LandingMetadataFields
      }
    }
  }
  ${LandingMetadataFieldsFragmentDoc}
`;
export const LoginPhotosDocument = gql`
  query loginPhotos($locale: String, $preview: Boolean) {
    landingMetadataCollection(limit: 1, locale: $locale, preview: $preview) {
      items {
        loginPhotosCollection(limit: 8) {
          items {
            ...ImageFields
          }
        }
      }
    }
  }
  ${ImageFieldsFragmentDoc}
`;
export const PageBlogDocument = gql`
  query pageBlog(
    $locale: String
    $preview: Boolean
    $limit: Int
    $order: [PageBlogPostOrder]
    $where: PageBlogPostFilter
  ) {
    pageLandingCollection(limit: 1, locale: $locale, preview: $preview) {
      items {
        ...PageLandingFields
      }
    }
    pageBlogPostCollection(
      limit: $limit
      locale: $locale
      preview: $preview
      order: $order
      where: $where
    ) {
      items {
        ...ReferencePageBlogPostFields
      }
    }
  }
  ${PageLandingFieldsFragmentDoc}
  ${SeoFieldsFragmentDoc}
  ${ImageFieldsFragmentDoc}
  ${ReferencePageBlogPostFieldsFragmentDoc}
  ${AuthorFieldsFragmentDoc}
`;
export const PageBlogDetailDocument = gql`
  query pageBlogDetail($slug: String!, $locale: String, $preview: Boolean) {
    pageBlogPostCollection(limit: 1, where: { slug: $slug }, locale: $locale, preview: $preview) {
      items {
        ...PageBlogPostFields
      }
    }
    pageLandingCollection(limit: 1, locale: $locale, preview: $preview) {
      items {
        ...PageLandingFields
      }
    }
  }
  ${PageBlogPostFieldsFragmentDoc}
  ${SeoFieldsFragmentDoc}
  ${ImageFieldsFragmentDoc}
  ${AuthorFieldsFragmentDoc}
  ${RichImageFieldsFragmentDoc}
  ${ReferencePageBlogPostFieldsFragmentDoc}
  ${PageLandingFieldsFragmentDoc}
`;
export const PageBlogPostDocument = gql`
  query pageBlogPost($slug: String!, $locale: String, $preview: Boolean) {
    pageBlogPostCollection(limit: 1, where: { slug: $slug }, locale: $locale, preview: $preview) {
      items {
        ...PageBlogPostFields
      }
    }
  }
  ${PageBlogPostFieldsFragmentDoc}
  ${SeoFieldsFragmentDoc}
  ${ImageFieldsFragmentDoc}
  ${AuthorFieldsFragmentDoc}
  ${RichImageFieldsFragmentDoc}
  ${ReferencePageBlogPostFieldsFragmentDoc}
`;
export const PageBlogPostCollectionDocument = gql`
  query pageBlogPostCollection(
    $locale: String
    $preview: Boolean
    $limit: Int
    $order: [PageBlogPostOrder]
    $where: PageBlogPostFilter
  ) {
    pageBlogPostCollection(
      limit: $limit
      locale: $locale
      preview: $preview
      order: $order
      where: $where
    ) {
      items {
        ...PageBlogPostFields
      }
    }
  }
  ${PageBlogPostFieldsFragmentDoc}
  ${SeoFieldsFragmentDoc}
  ${ImageFieldsFragmentDoc}
  ${AuthorFieldsFragmentDoc}
  ${RichImageFieldsFragmentDoc}
  ${ReferencePageBlogPostFieldsFragmentDoc}
`;
export const PageCookiePolicyDocument = gql`
  query pageCookiePolicy($locale: String, $preview: Boolean) {
    pageCookiePolicyCollection(limit: 1, locale: $locale, preview: $preview) {
      items {
        ...PageCookiePolicyFields
      }
    }
  }
  ${PageCookiePolicyFieldsFragmentDoc}
  ${RichImageFieldsFragmentDoc}
  ${ImageFieldsFragmentDoc}
`;
export const PageFaqDocument = gql`
  query pageFaq($locale: String, $preview: Boolean) {
    pageFaqCollection(limit: 1, locale: $locale, preview: $preview) {
      items {
        ...PageFaqFields
      }
    }
  }
  ${PageFaqFieldsFragmentDoc}
  ${ImageFieldsFragmentDoc}
  ${FaqQuestionFieldsFragmentDoc}
`;
export const PageForceUpdateDocument = gql`
  query pageForceUpdate($preview: Boolean, $locale: String) {
    pageForceUpdateCollection(
      limit: 1
      order: [sys_publishedAt_DESC]
      preview: $preview
      locale: $locale
    ) {
      items {
        ...PageForceUpdateFields
      }
    }
  }
  ${PageForceUpdateFieldsFragmentDoc}
  ${ButtonFieldsFragmentDoc}
`;
export const PageHomeDocument = gql`
  query pageHome($locale: String, $preview: Boolean) {
    pageHomeHeroCollection(limit: 1, locale: $locale, preview: $preview) {
      items {
        ...PageHomeHeroFields
      }
    }
    pageHomeMissionCollection(limit: 1, locale: $locale, preview: $preview) {
      items {
        ...PageHomeMissionFields
      }
    }
    pageHomeFeaturesCollection(limit: 1, locale: $locale, preview: $preview) {
      items {
        ...PageHomeFeaturesFields
      }
    }
    pageHomePartnersCollection(limit: 1, locale: $locale, preview: $preview) {
      items {
        ...PageHomePartnersFields
      }
    }
    footerCollection(limit: 1, locale: $locale, preview: $preview) {
      items {
        ...FooterFields
      }
    }
    landingMetadataCollection(limit: 1, locale: $locale, preview: $preview) {
      items {
        ...LandingMetadataFields
      }
    }
  }
  ${PageHomeHeroFieldsFragmentDoc}
  ${ButtonFieldsFragmentDoc}
  ${PageHomeMissionFieldsFragmentDoc}
  ${RichImageFieldsFragmentDoc}
  ${ImageFieldsFragmentDoc}
  ${PageHomeFeaturesFieldsFragmentDoc}
  ${FeatureFieldsFragmentDoc}
  ${PageHomePartnersFieldsFragmentDoc}
  ${PartnerFieldsFragmentDoc}
  ${FooterFieldsFragmentDoc}
  ${LandingMetadataFieldsFragmentDoc}
`;
export const PageHomeFeaturesDocument = gql`
  query pageHomeFeatures($locale: String, $preview: Boolean) {
    pageHomeFeaturesCollection(limit: 1, locale: $locale, preview: $preview) {
      items {
        ...PageHomeFeaturesFields
      }
    }
  }
  ${PageHomeFeaturesFieldsFragmentDoc}
  ${FeatureFieldsFragmentDoc}
  ${ImageFieldsFragmentDoc}
`;
export const PageHomeHeroDocument = gql`
  query pageHomeHero($locale: String, $preview: Boolean) {
    pageHomeHeroCollection(limit: 1, locale: $locale, preview: $preview) {
      items {
        ...PageHomeHeroFields
      }
    }
  }
  ${PageHomeHeroFieldsFragmentDoc}
  ${ButtonFieldsFragmentDoc}
`;
export const PageHomeMissionDocument = gql`
  query pageHomeMission($locale: String, $preview: Boolean) {
    pageHomeMissionCollection(limit: 1, locale: $locale, preview: $preview) {
      items {
        ...PageHomeMissionFields
      }
    }
  }
  ${PageHomeMissionFieldsFragmentDoc}
  ${RichImageFieldsFragmentDoc}
  ${ImageFieldsFragmentDoc}
`;
export const PageHomePartnersDocument = gql`
  query pageHomePartners($locale: String, $preview: Boolean) {
    pageHomePartnersCollection(limit: 1, locale: $locale, preview: $preview) {
      items {
        ...PageHomePartnersFields
      }
    }
  }
  ${PageHomePartnersFieldsFragmentDoc}
  ${PartnerFieldsFragmentDoc}
  ${ImageFieldsFragmentDoc}
`;
export const PageLandingDocument = gql`
  query pageLanding($locale: String, $preview: Boolean) {
    pageLandingCollection(limit: 1, locale: $locale, preview: $preview) {
      items {
        ...PageLandingFields
      }
    }
  }
  ${PageLandingFieldsFragmentDoc}
  ${SeoFieldsFragmentDoc}
  ${ImageFieldsFragmentDoc}
  ${ReferencePageBlogPostFieldsFragmentDoc}
  ${AuthorFieldsFragmentDoc}
`;
export const PageLandingCollectionDocument = gql`
  query pageLandingCollection($locale: String, $preview: Boolean) {
    pageLandingCollection(limit: 100, locale: $locale, preview: $preview) {
      items {
        ...PageLandingFields
      }
    }
  }
  ${PageLandingFieldsFragmentDoc}
  ${SeoFieldsFragmentDoc}
  ${ImageFieldsFragmentDoc}
  ${ReferencePageBlogPostFieldsFragmentDoc}
  ${AuthorFieldsFragmentDoc}
`;
export const PagePoliciesDocument = gql`
  query pagePolicies($locale: String, $preview: Boolean) {
    pagePoliciesCollection(limit: 1, locale: $locale, preview: $preview) {
      items {
        ...PagePoliciesFields
      }
    }
  }
  ${PagePoliciesFieldsFragmentDoc}
  ${RichImageFieldsFragmentDoc}
  ${ImageFieldsFragmentDoc}
`;
export const PageTermsAndConditionsDocument = gql`
  query pageTermsAndConditions($locale: String, $preview: Boolean, $useFallbackLocale: Boolean) {
    pageTermsAndConditionsCollection(
      limit: 1
      locale: $locale
      preview: $preview
      useFallbackLocale: $useFallbackLocale
    ) {
      items {
        ...PageTermsAndConditionsFields
      }
    }
  }
  ${PageTermsAndConditionsFieldsFragmentDoc}
  ${RichImageFieldsFragmentDoc}
  ${ImageFieldsFragmentDoc}
`;
export const PublicNavigationDocument = gql`
  query publicNavigation($locale: String, $preview: Boolean) {
    footerCollection(limit: 1, locale: $locale, preview: $preview) {
      items {
        navigationButtonsCollection(limit: 6) {
          items {
            ...ButtonFields
          }
        }
      }
    }
  }
  ${ButtonFieldsFragmentDoc}
`;
export const PublicAssistantDocument = gql`
  query publicAssistant($locale: String, $preview: Boolean) {
    pageHomeFeaturesCollection(limit: 1, locale: $locale, preview: $preview) {
      items {
        ...PublicAssistantFields
      }
    }
  }
  ${PublicAssistantFieldsFragmentDoc}
  ${PublicFeatureFieldsFragmentDoc}
  ${ImageFieldsFragmentDoc}
  ${ButtonFieldsFragmentDoc}
  ${SeoFieldsFragmentDoc}
`;
export const PublicHomeDocument = gql`
  query publicHome($locale: String, $preview: Boolean) {
    pageHomeHeroCollection(limit: 1, locale: $locale, preview: $preview) {
      items {
        ...PublicHeroFields
      }
    }
    pageHomeFeaturesCollection(limit: 1, locale: $locale, preview: $preview) {
      items {
        ...PublicHomeSectionsFields
      }
    }
    pageHomePartnersCollection(limit: 1, locale: $locale, preview: $preview) {
      items {
        ...PageHomePartnersFields
      }
    }
    footerCollection(limit: 1, locale: $locale, preview: $preview) {
      items {
        ...FooterFields
      }
    }
    landingMetadataCollection(limit: 1, locale: $locale, preview: $preview) {
      items {
        ...LandingMetadataFields
      }
    }
  }
  ${PublicHeroFieldsFragmentDoc}
  ${ButtonFieldsFragmentDoc}
  ${ImageFieldsFragmentDoc}
  ${PublicHomeSectionsFieldsFragmentDoc}
  ${PublicFeatureFieldsFragmentDoc}
  ${PageHomePartnersFieldsFragmentDoc}
  ${PartnerFieldsFragmentDoc}
  ${FooterFieldsFragmentDoc}
  ${LandingMetadataFieldsFragmentDoc}
`;
export const PublicPlotsDocument = gql`
  query publicPlots($locale: String, $preview: Boolean) {
    pageHomeFeaturesCollection(limit: 1, locale: $locale, preview: $preview) {
      items {
        ...PublicPlotsFields
      }
    }
  }
  ${PublicPlotsFieldsFragmentDoc}
  ${ImageFieldsFragmentDoc}
  ${PublicFeatureFieldsFragmentDoc}
  ${ButtonFieldsFragmentDoc}
  ${SeoFieldsFragmentDoc}
`;
export const PublicHomeProductDocument = gql`
  query publicHomeProduct($locale: String, $preview: Boolean) {
    pageHomeFeaturesCollection(limit: 1, locale: $locale, preview: $preview) {
      items {
        ...PublicHomeProductFields
      }
    }
  }
  ${PublicHomeProductFieldsFragmentDoc}
  ${ProductFeatureFieldsFragmentDoc}
  ${PublicFeatureFieldsFragmentDoc}
  ${ImageFieldsFragmentDoc}
  ${ButtonFieldsFragmentDoc}
  ${FaqQuestionFieldsFragmentDoc}
`;
export const PublicProductDocument = gql`
  query publicProduct($locale: String, $preview: Boolean) {
    pageHomeFeaturesCollection(limit: 1, locale: $locale, preview: $preview) {
      items {
        ...PublicProductFields
      }
    }
  }
  ${PublicProductFieldsFragmentDoc}
  ${ProductFeatureFieldsFragmentDoc}
  ${PublicFeatureFieldsFragmentDoc}
  ${ImageFieldsFragmentDoc}
  ${ButtonFieldsFragmentDoc}
  ${SeoFieldsFragmentDoc}
`;
export const ActiveReleaseNotesDocument = gql`
  query activeReleaseNotes(
    $preview: Boolean
    $now: DateTime!
    $locale: String
    $surfaces: [String]
  ) {
    componentReleaseNoteCollection(
      preview: $preview
      locale: $locale
      order: [publishedAt_DESC]
      where: { active: true, surfaces_in: $surfaces, publishedAt_lte: $now }
    ) {
      items {
        ...ComponentReleaseNoteFields
      }
    }
  }
  ${ComponentReleaseNoteFieldsFragmentDoc}
  ${ImageFieldsFragmentDoc}
  ${ButtonFieldsFragmentDoc}
  ${SeoFieldsFragmentDoc}
`;
export const AllReleaseNotesDocument = gql`
  query allReleaseNotes(
    $preview: Boolean
    $now: DateTime!
    $locale: String
    $limit: Int = 100
    $skip: Int = 0
  ) {
    componentReleaseNoteCollection(
      preview: $preview
      locale: $locale
      limit: $limit
      skip: $skip
      order: [publishedAt_DESC]
      where: { active: true, publishedAt_lte: $now }
    ) {
      total
      items {
        ...ComponentReleaseNoteFields
      }
    }
  }
  ${ComponentReleaseNoteFieldsFragmentDoc}
  ${ImageFieldsFragmentDoc}
  ${ButtonFieldsFragmentDoc}
  ${SeoFieldsFragmentDoc}
`;
export const ReleaseNoteBySlugDocument = gql`
  query releaseNoteBySlug($slug: String!, $locale: String, $preview: Boolean) {
    componentReleaseNoteCollection(
      limit: 1
      preview: $preview
      locale: $locale
      where: { slug: $slug, active: true }
    ) {
      items {
        ...ComponentReleaseNoteDetailFields
      }
    }
  }
  ${ComponentReleaseNoteDetailFieldsFragmentDoc}
  ${ComponentReleaseNoteFieldsFragmentDoc}
  ${ImageFieldsFragmentDoc}
  ${ButtonFieldsFragmentDoc}
  ${SeoFieldsFragmentDoc}
  ${RichImageFieldsFragmentDoc}
`;
export const ReleasesPhotoDocument = gql`
  query releasesPhoto($locale: String, $preview: Boolean) {
    landingMetadataCollection(limit: 1, locale: $locale, preview: $preview) {
      items {
        releasesPhoto {
          ...ImageFields
        }
        releasesPhotoAlt
      }
    }
  }
  ${ImageFieldsFragmentDoc}
`;
export const SitemapPagesDocument = gql`
  query sitemapPages($locale: String!, $limit: Int = 100, $skip: Int = 0) {
    ...sitemapPagesFields
  }
  ${SitemapPagesFieldsFragmentDoc}
`;

export type SdkFunctionWrapper = <T>(
  action: (requestHeaders?: Record<string, string>) => Promise<T>,
  operationName: string,
  operationType?: string,
  variables?: any,
) => Promise<T>;

const defaultWrapper: SdkFunctionWrapper = (action, _operationName, _operationType, _variables) =>
  action();

export function getSdk(client: GraphQLClient, withWrapper: SdkFunctionWrapper = defaultWrapper) {
  return {
    activeAlerts(
      variables: ActiveAlertsQueryVariables,
      requestHeaders?: GraphQLClientRequestHeaders,
      signal?: RequestInit["signal"],
    ): Promise<ActiveAlertsQuery> {
      return withWrapper(
        (wrappedRequestHeaders) =>
          client.request<ActiveAlertsQuery>({
            document: ActiveAlertsDocument,
            variables,
            requestHeaders: { ...requestHeaders, ...wrappedRequestHeaders },
            signal,
          }),
        "activeAlerts",
        "query",
        variables,
      );
    },
    componentEmailByName(
      variables: ComponentEmailByNameQueryVariables,
      requestHeaders?: GraphQLClientRequestHeaders,
      signal?: RequestInit["signal"],
    ): Promise<ComponentEmailByNameQuery> {
      return withWrapper(
        (wrappedRequestHeaders) =>
          client.request<ComponentEmailByNameQuery>({
            document: ComponentEmailByNameDocument,
            variables,
            requestHeaders: { ...requestHeaders, ...wrappedRequestHeaders },
            signal,
          }),
        "componentEmailByName",
        "query",
        variables,
      );
    },
    footer(
      variables?: FooterQueryVariables,
      requestHeaders?: GraphQLClientRequestHeaders,
      signal?: RequestInit["signal"],
    ): Promise<FooterQuery> {
      return withWrapper(
        (wrappedRequestHeaders) =>
          client.request<FooterQuery>({
            document: FooterDocument,
            variables,
            requestHeaders: { ...requestHeaders, ...wrappedRequestHeaders },
            signal,
          }),
        "footer",
        "query",
        variables,
      );
    },
    landingMetadata(
      variables?: LandingMetadataQueryVariables,
      requestHeaders?: GraphQLClientRequestHeaders,
      signal?: RequestInit["signal"],
    ): Promise<LandingMetadataQuery> {
      return withWrapper(
        (wrappedRequestHeaders) =>
          client.request<LandingMetadataQuery>({
            document: LandingMetadataDocument,
            variables,
            requestHeaders: { ...requestHeaders, ...wrappedRequestHeaders },
            signal,
          }),
        "landingMetadata",
        "query",
        variables,
      );
    },
    loginPhotos(
      variables?: LoginPhotosQueryVariables,
      requestHeaders?: GraphQLClientRequestHeaders,
      signal?: RequestInit["signal"],
    ): Promise<LoginPhotosQuery> {
      return withWrapper(
        (wrappedRequestHeaders) =>
          client.request<LoginPhotosQuery>({
            document: LoginPhotosDocument,
            variables,
            requestHeaders: { ...requestHeaders, ...wrappedRequestHeaders },
            signal,
          }),
        "loginPhotos",
        "query",
        variables,
      );
    },
    pageBlog(
      variables?: PageBlogQueryVariables,
      requestHeaders?: GraphQLClientRequestHeaders,
      signal?: RequestInit["signal"],
    ): Promise<PageBlogQuery> {
      return withWrapper(
        (wrappedRequestHeaders) =>
          client.request<PageBlogQuery>({
            document: PageBlogDocument,
            variables,
            requestHeaders: { ...requestHeaders, ...wrappedRequestHeaders },
            signal,
          }),
        "pageBlog",
        "query",
        variables,
      );
    },
    pageBlogDetail(
      variables: PageBlogDetailQueryVariables,
      requestHeaders?: GraphQLClientRequestHeaders,
      signal?: RequestInit["signal"],
    ): Promise<PageBlogDetailQuery> {
      return withWrapper(
        (wrappedRequestHeaders) =>
          client.request<PageBlogDetailQuery>({
            document: PageBlogDetailDocument,
            variables,
            requestHeaders: { ...requestHeaders, ...wrappedRequestHeaders },
            signal,
          }),
        "pageBlogDetail",
        "query",
        variables,
      );
    },
    pageBlogPost(
      variables: PageBlogPostQueryVariables,
      requestHeaders?: GraphQLClientRequestHeaders,
      signal?: RequestInit["signal"],
    ): Promise<PageBlogPostQuery> {
      return withWrapper(
        (wrappedRequestHeaders) =>
          client.request<PageBlogPostQuery>({
            document: PageBlogPostDocument,
            variables,
            requestHeaders: { ...requestHeaders, ...wrappedRequestHeaders },
            signal,
          }),
        "pageBlogPost",
        "query",
        variables,
      );
    },
    pageBlogPostCollection(
      variables?: PageBlogPostCollectionQueryVariables,
      requestHeaders?: GraphQLClientRequestHeaders,
      signal?: RequestInit["signal"],
    ): Promise<PageBlogPostCollectionQuery> {
      return withWrapper(
        (wrappedRequestHeaders) =>
          client.request<PageBlogPostCollectionQuery>({
            document: PageBlogPostCollectionDocument,
            variables,
            requestHeaders: { ...requestHeaders, ...wrappedRequestHeaders },
            signal,
          }),
        "pageBlogPostCollection",
        "query",
        variables,
      );
    },
    pageCookiePolicy(
      variables?: PageCookiePolicyQueryVariables,
      requestHeaders?: GraphQLClientRequestHeaders,
      signal?: RequestInit["signal"],
    ): Promise<PageCookiePolicyQuery> {
      return withWrapper(
        (wrappedRequestHeaders) =>
          client.request<PageCookiePolicyQuery>({
            document: PageCookiePolicyDocument,
            variables,
            requestHeaders: { ...requestHeaders, ...wrappedRequestHeaders },
            signal,
          }),
        "pageCookiePolicy",
        "query",
        variables,
      );
    },
    pageFaq(
      variables?: PageFaqQueryVariables,
      requestHeaders?: GraphQLClientRequestHeaders,
      signal?: RequestInit["signal"],
    ): Promise<PageFaqQuery> {
      return withWrapper(
        (wrappedRequestHeaders) =>
          client.request<PageFaqQuery>({
            document: PageFaqDocument,
            variables,
            requestHeaders: { ...requestHeaders, ...wrappedRequestHeaders },
            signal,
          }),
        "pageFaq",
        "query",
        variables,
      );
    },
    pageForceUpdate(
      variables?: PageForceUpdateQueryVariables,
      requestHeaders?: GraphQLClientRequestHeaders,
      signal?: RequestInit["signal"],
    ): Promise<PageForceUpdateQuery> {
      return withWrapper(
        (wrappedRequestHeaders) =>
          client.request<PageForceUpdateQuery>({
            document: PageForceUpdateDocument,
            variables,
            requestHeaders: { ...requestHeaders, ...wrappedRequestHeaders },
            signal,
          }),
        "pageForceUpdate",
        "query",
        variables,
      );
    },
    pageHome(
      variables?: PageHomeQueryVariables,
      requestHeaders?: GraphQLClientRequestHeaders,
      signal?: RequestInit["signal"],
    ): Promise<PageHomeQuery> {
      return withWrapper(
        (wrappedRequestHeaders) =>
          client.request<PageHomeQuery>({
            document: PageHomeDocument,
            variables,
            requestHeaders: { ...requestHeaders, ...wrappedRequestHeaders },
            signal,
          }),
        "pageHome",
        "query",
        variables,
      );
    },
    pageHomeFeatures(
      variables?: PageHomeFeaturesQueryVariables,
      requestHeaders?: GraphQLClientRequestHeaders,
      signal?: RequestInit["signal"],
    ): Promise<PageHomeFeaturesQuery> {
      return withWrapper(
        (wrappedRequestHeaders) =>
          client.request<PageHomeFeaturesQuery>({
            document: PageHomeFeaturesDocument,
            variables,
            requestHeaders: { ...requestHeaders, ...wrappedRequestHeaders },
            signal,
          }),
        "pageHomeFeatures",
        "query",
        variables,
      );
    },
    pageHomeHero(
      variables?: PageHomeHeroQueryVariables,
      requestHeaders?: GraphQLClientRequestHeaders,
      signal?: RequestInit["signal"],
    ): Promise<PageHomeHeroQuery> {
      return withWrapper(
        (wrappedRequestHeaders) =>
          client.request<PageHomeHeroQuery>({
            document: PageHomeHeroDocument,
            variables,
            requestHeaders: { ...requestHeaders, ...wrappedRequestHeaders },
            signal,
          }),
        "pageHomeHero",
        "query",
        variables,
      );
    },
    pageHomeMission(
      variables?: PageHomeMissionQueryVariables,
      requestHeaders?: GraphQLClientRequestHeaders,
      signal?: RequestInit["signal"],
    ): Promise<PageHomeMissionQuery> {
      return withWrapper(
        (wrappedRequestHeaders) =>
          client.request<PageHomeMissionQuery>({
            document: PageHomeMissionDocument,
            variables,
            requestHeaders: { ...requestHeaders, ...wrappedRequestHeaders },
            signal,
          }),
        "pageHomeMission",
        "query",
        variables,
      );
    },
    pageHomePartners(
      variables?: PageHomePartnersQueryVariables,
      requestHeaders?: GraphQLClientRequestHeaders,
      signal?: RequestInit["signal"],
    ): Promise<PageHomePartnersQuery> {
      return withWrapper(
        (wrappedRequestHeaders) =>
          client.request<PageHomePartnersQuery>({
            document: PageHomePartnersDocument,
            variables,
            requestHeaders: { ...requestHeaders, ...wrappedRequestHeaders },
            signal,
          }),
        "pageHomePartners",
        "query",
        variables,
      );
    },
    pageLanding(
      variables?: PageLandingQueryVariables,
      requestHeaders?: GraphQLClientRequestHeaders,
      signal?: RequestInit["signal"],
    ): Promise<PageLandingQuery> {
      return withWrapper(
        (wrappedRequestHeaders) =>
          client.request<PageLandingQuery>({
            document: PageLandingDocument,
            variables,
            requestHeaders: { ...requestHeaders, ...wrappedRequestHeaders },
            signal,
          }),
        "pageLanding",
        "query",
        variables,
      );
    },
    pageLandingCollection(
      variables?: PageLandingCollectionQueryVariables,
      requestHeaders?: GraphQLClientRequestHeaders,
      signal?: RequestInit["signal"],
    ): Promise<PageLandingCollectionQuery> {
      return withWrapper(
        (wrappedRequestHeaders) =>
          client.request<PageLandingCollectionQuery>({
            document: PageLandingCollectionDocument,
            variables,
            requestHeaders: { ...requestHeaders, ...wrappedRequestHeaders },
            signal,
          }),
        "pageLandingCollection",
        "query",
        variables,
      );
    },
    pagePolicies(
      variables?: PagePoliciesQueryVariables,
      requestHeaders?: GraphQLClientRequestHeaders,
      signal?: RequestInit["signal"],
    ): Promise<PagePoliciesQuery> {
      return withWrapper(
        (wrappedRequestHeaders) =>
          client.request<PagePoliciesQuery>({
            document: PagePoliciesDocument,
            variables,
            requestHeaders: { ...requestHeaders, ...wrappedRequestHeaders },
            signal,
          }),
        "pagePolicies",
        "query",
        variables,
      );
    },
    pageTermsAndConditions(
      variables?: PageTermsAndConditionsQueryVariables,
      requestHeaders?: GraphQLClientRequestHeaders,
      signal?: RequestInit["signal"],
    ): Promise<PageTermsAndConditionsQuery> {
      return withWrapper(
        (wrappedRequestHeaders) =>
          client.request<PageTermsAndConditionsQuery>({
            document: PageTermsAndConditionsDocument,
            variables,
            requestHeaders: { ...requestHeaders, ...wrappedRequestHeaders },
            signal,
          }),
        "pageTermsAndConditions",
        "query",
        variables,
      );
    },
    publicNavigation(
      variables?: PublicNavigationQueryVariables,
      requestHeaders?: GraphQLClientRequestHeaders,
      signal?: RequestInit["signal"],
    ): Promise<PublicNavigationQuery> {
      return withWrapper(
        (wrappedRequestHeaders) =>
          client.request<PublicNavigationQuery>({
            document: PublicNavigationDocument,
            variables,
            requestHeaders: { ...requestHeaders, ...wrappedRequestHeaders },
            signal,
          }),
        "publicNavigation",
        "query",
        variables,
      );
    },
    publicAssistant(
      variables?: PublicAssistantQueryVariables,
      requestHeaders?: GraphQLClientRequestHeaders,
      signal?: RequestInit["signal"],
    ): Promise<PublicAssistantQuery> {
      return withWrapper(
        (wrappedRequestHeaders) =>
          client.request<PublicAssistantQuery>({
            document: PublicAssistantDocument,
            variables,
            requestHeaders: { ...requestHeaders, ...wrappedRequestHeaders },
            signal,
          }),
        "publicAssistant",
        "query",
        variables,
      );
    },
    publicHome(
      variables?: PublicHomeQueryVariables,
      requestHeaders?: GraphQLClientRequestHeaders,
      signal?: RequestInit["signal"],
    ): Promise<PublicHomeQuery> {
      return withWrapper(
        (wrappedRequestHeaders) =>
          client.request<PublicHomeQuery>({
            document: PublicHomeDocument,
            variables,
            requestHeaders: { ...requestHeaders, ...wrappedRequestHeaders },
            signal,
          }),
        "publicHome",
        "query",
        variables,
      );
    },
    publicPlots(
      variables?: PublicPlotsQueryVariables,
      requestHeaders?: GraphQLClientRequestHeaders,
      signal?: RequestInit["signal"],
    ): Promise<PublicPlotsQuery> {
      return withWrapper(
        (wrappedRequestHeaders) =>
          client.request<PublicPlotsQuery>({
            document: PublicPlotsDocument,
            variables,
            requestHeaders: { ...requestHeaders, ...wrappedRequestHeaders },
            signal,
          }),
        "publicPlots",
        "query",
        variables,
      );
    },
    publicHomeProduct(
      variables?: PublicHomeProductQueryVariables,
      requestHeaders?: GraphQLClientRequestHeaders,
      signal?: RequestInit["signal"],
    ): Promise<PublicHomeProductQuery> {
      return withWrapper(
        (wrappedRequestHeaders) =>
          client.request<PublicHomeProductQuery>({
            document: PublicHomeProductDocument,
            variables,
            requestHeaders: { ...requestHeaders, ...wrappedRequestHeaders },
            signal,
          }),
        "publicHomeProduct",
        "query",
        variables,
      );
    },
    publicProduct(
      variables?: PublicProductQueryVariables,
      requestHeaders?: GraphQLClientRequestHeaders,
      signal?: RequestInit["signal"],
    ): Promise<PublicProductQuery> {
      return withWrapper(
        (wrappedRequestHeaders) =>
          client.request<PublicProductQuery>({
            document: PublicProductDocument,
            variables,
            requestHeaders: { ...requestHeaders, ...wrappedRequestHeaders },
            signal,
          }),
        "publicProduct",
        "query",
        variables,
      );
    },
    activeReleaseNotes(
      variables: ActiveReleaseNotesQueryVariables,
      requestHeaders?: GraphQLClientRequestHeaders,
      signal?: RequestInit["signal"],
    ): Promise<ActiveReleaseNotesQuery> {
      return withWrapper(
        (wrappedRequestHeaders) =>
          client.request<ActiveReleaseNotesQuery>({
            document: ActiveReleaseNotesDocument,
            variables,
            requestHeaders: { ...requestHeaders, ...wrappedRequestHeaders },
            signal,
          }),
        "activeReleaseNotes",
        "query",
        variables,
      );
    },
    allReleaseNotes(
      variables: AllReleaseNotesQueryVariables,
      requestHeaders?: GraphQLClientRequestHeaders,
      signal?: RequestInit["signal"],
    ): Promise<AllReleaseNotesQuery> {
      return withWrapper(
        (wrappedRequestHeaders) =>
          client.request<AllReleaseNotesQuery>({
            document: AllReleaseNotesDocument,
            variables,
            requestHeaders: { ...requestHeaders, ...wrappedRequestHeaders },
            signal,
          }),
        "allReleaseNotes",
        "query",
        variables,
      );
    },
    releaseNoteBySlug(
      variables: ReleaseNoteBySlugQueryVariables,
      requestHeaders?: GraphQLClientRequestHeaders,
      signal?: RequestInit["signal"],
    ): Promise<ReleaseNoteBySlugQuery> {
      return withWrapper(
        (wrappedRequestHeaders) =>
          client.request<ReleaseNoteBySlugQuery>({
            document: ReleaseNoteBySlugDocument,
            variables,
            requestHeaders: { ...requestHeaders, ...wrappedRequestHeaders },
            signal,
          }),
        "releaseNoteBySlug",
        "query",
        variables,
      );
    },
    releasesPhoto(
      variables?: ReleasesPhotoQueryVariables,
      requestHeaders?: GraphQLClientRequestHeaders,
      signal?: RequestInit["signal"],
    ): Promise<ReleasesPhotoQuery> {
      return withWrapper(
        (wrappedRequestHeaders) =>
          client.request<ReleasesPhotoQuery>({
            document: ReleasesPhotoDocument,
            variables,
            requestHeaders: { ...requestHeaders, ...wrappedRequestHeaders },
            signal,
          }),
        "releasesPhoto",
        "query",
        variables,
      );
    },
    sitemapPages(
      variables: SitemapPagesQueryVariables,
      requestHeaders?: GraphQLClientRequestHeaders,
      signal?: RequestInit["signal"],
    ): Promise<SitemapPagesQuery> {
      return withWrapper(
        (wrappedRequestHeaders) =>
          client.request<SitemapPagesQuery>({
            document: SitemapPagesDocument,
            variables,
            requestHeaders: { ...requestHeaders, ...wrappedRequestHeaders },
            signal,
          }),
        "sitemapPages",
        "query",
        variables,
      );
    },
  };
}
export type Sdk = ReturnType<typeof getSdk>;
