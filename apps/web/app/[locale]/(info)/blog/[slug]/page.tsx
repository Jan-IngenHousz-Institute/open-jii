import type { Metadata } from "next";
import { unstable_cache } from "next/cache";
import { draftMode } from "next/headers";
import { notFound } from "next/navigation";
import { cache } from "react";
import { ArticleContent } from "~/components/cms/article/article-content";
import { ArticleHero } from "~/components/cms/article/article-hero";
import { ArticleTileGrid } from "~/components/cms/article/article-title-grid";
import { Container } from "~/components/cms/shared/container";
import { PUBLISHED_CONTENT_SECONDS } from "~/lib/cms-cache";
import { getContentfulClients } from "~/lib/contentful";
import { safeMetadata } from "~/lib/safe-metadata";

import type { Locale } from "@repo/i18n/config";
import { defaultLocale, isKnownLocale } from "@repo/i18n/config";
import initTranslations from "@repo/i18n/server";

interface BlogPageProps {
  params: Promise<{
    locale: string;
    slug: string;
  }>;
}

async function fetchBlogDetail(locale: Locale, slug: string, preview: boolean) {
  const { previewClient, client } = await getContentfulClients();
  return (preview ? previewClient : client).pageBlogDetail({ locale, slug, preview });
}

const getPublishedBlogDetail = unstable_cache(
  (locale: Locale, slug: string) => fetchBlogDetail(locale, slug, false),
  ["pageBlogDetail"],
  { revalidate: PUBLISHED_CONTENT_SECONDS },
);

const getBlogDetailData = cache(async (locale: Locale, slug: string, preview: boolean) => {
  const blogDetailData = await (preview
    ? fetchBlogDetail(locale, slug, true)
    : getPublishedBlogDetail(locale, slug));
  return {
    blogPost: blogDetailData.pageBlogPostCollection?.items[0],
    landingPage: blogDetailData.pageLandingCollection?.items[0],
  };
});

export async function generateMetadata({ params }: BlogPageProps): Promise<Metadata> {
  const { locale, slug } = await params;
  if (!isKnownLocale(locale)) {
    notFound();
  }

  return safeMetadata(async () => {
    const { isEnabled: preview } = await draftMode();
    const { blogPost } = await getBlogDetailData(locale, slug, preview);

    const canonical = `/${locale}/blog/${slug}`;
    const metadata: Metadata = {
      alternates: {
        canonical,
        // Only the default locale is guaranteed while locale availability is request-time flagged.
        languages: { [defaultLocale]: `/${defaultLocale}/blog/${slug}` },
      },
    };

    if (blogPost?.seoFields) {
      metadata.title = blogPost.seoFields.pageTitle;
      metadata.description = blogPost.seoFields.pageDescription;
      metadata.robots = {
        follow: !blogPost.seoFields.nofollow,
        index: !blogPost.seoFields.noindex,
      };
    }

    return metadata;
  });
}

// The layout builds a locale ahead only when the build can read the CMS; without one, Next still
// calls this, with no locale. A post published later renders on its first visit.
export async function generateStaticParams({ params }: { params: { locale?: string } }) {
  if (!params.locale || !isKnownLocale(params.locale)) {
    return [];
  }

  const { client } = await getContentfulClients();
  const { pageBlogPostCollection } = await client.sitemapPages({ locale: params.locale });
  return (pageBlogPostCollection?.items ?? []).flatMap((post) =>
    post?.slug ? [{ slug: post.slug }] : [],
  );
}

export default async function Page({ params }: BlogPageProps) {
  const { locale, slug } = await params;
  if (!isKnownLocale(locale)) {
    notFound();
  }

  const { isEnabled: preview } = await draftMode();
  const { t } = await initTranslations({ locale });
  const { blogPost, landingPage } = await getBlogDetailData(locale, slug, preview);
  const relatedPosts = blogPost?.relatedBlogPostsCollection?.items;
  const isFeatured = Boolean(
    blogPost?.slug && landingPage?.featuredBlogPost?.slug === blogPost.slug,
  );

  if (!blogPost) {
    notFound();
  }

  return (
    <div className="py-20">
      <Container>
        <ArticleHero article={blogPost} isFeatured={isFeatured} isReversedLayout={true} />
      </Container>
      <Container className="mt-8 max-w-4xl">
        <ArticleContent article={blogPost} />
      </Container>
      {relatedPosts && relatedPosts.length > 0 && (
        <Container className="mt-8 max-w-5xl">
          <h2 className="mb-4 text-2xl font-medium md:mb-6 md:text-3xl">
            {t("article.relatedArticles")}
          </h2>
          <ArticleTileGrid
            articles={relatedPosts.filter((post): post is NonNullable<typeof post> => !!post?.slug)}
            locale={locale}
          />
        </Container>
      )}
    </div>
  );
}
