import type { Metadata, ResolvingMetadata } from "next";
import { unstable_cache } from "next/cache";
import { draftMode } from "next/headers";
import { notFound } from "next/navigation";
import { cache } from "react";
import { ArticleContent } from "~/components/cms/article/article-content";
import { ArticleHero } from "~/components/cms/article/article-hero";
import { ArticleTileGrid } from "~/components/cms/article/article-title-grid";
import { PublicArticle } from "~/components/cms/article/public-article";
import { isPublicSiteLaunched } from "~/components/cms/public-home/load-public-home";
import { hasImage } from "~/components/cms/public-home/public-photo";
import type { CoverImage } from "~/components/cms/reading/cover-picture";
import { Container } from "~/components/cms/shared/container";
import { PUBLISHED_CONTENT_SECONDS } from "~/lib/cms-cache";
import { getContentfulClients } from "~/lib/contentful";
import { withoutUnpublishedLinks } from "~/lib/contentful-partial";
import { safeMetadata } from "~/lib/safe-metadata";

import { defaultLocale } from "@repo/i18n/config";
import initTranslations from "@repo/i18n/server";

interface BlogPageProps {
  params: Promise<{
    locale: string;
    slug: string;
  }>;
}

const SHARE_WIDTH = 1200;

/** Covers are up to 6000 pixels wide, more than other sites accept. */
function shareImage(image: CoverImage) {
  const width = Math.min(image.width, SHARE_WIDTH);
  const url = new URL(image.url);
  url.searchParams.set("w", String(width));
  return {
    url: url.href,
    width,
    height: Math.round((image.height / image.width) * width),
    alt: image.description ?? undefined,
  };
}

async function fetchBlogDetail(locale: string, slug: string, preview: boolean) {
  const { previewClient, client } = await getContentfulClients();
  return withoutUnpublishedLinks(
    (preview ? previewClient : client).pageBlogDetail({ locale, slug, preview }),
  );
}

const getPublishedBlogDetail = unstable_cache(
  (locale: string, slug: string) => fetchBlogDetail(locale, slug, false),
  ["pageBlogDetail"],
  { revalidate: PUBLISHED_CONTENT_SECONDS },
);

const getBlogDetailData = cache(async (locale: string, slug: string, preview: boolean) => {
  const blogDetailData = await (preview
    ? fetchBlogDetail(locale, slug, true)
    : getPublishedBlogDetail(locale, slug));
  return {
    blogPost: blogDetailData.pageBlogPostCollection?.items[0],
    landingPage: blogDetailData.pageLandingCollection?.items[0],
  };
});

export function generateMetadata(
  { params }: BlogPageProps,
  parent: ResolvingMetadata,
): Promise<Metadata> {
  return safeMetadata(async () => {
    const { locale, slug } = await params;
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

    if (blogPost) {
      // The picture of a link on another site, which cannot show a drawing or a video.
      const shared = [
        ...(blogPost.seoFields?.shareImagesCollection?.items ?? []),
        blogPost.featuredImage,
      ].find((image) => hasImage(image) && /^image\/(?!svg)/.test(image.contentType ?? ""));
      const title = metadata.title ?? blogPost.title ?? undefined;
      const description = metadata.description ?? blogPost.shortDescription ?? undefined;
      // The words of a post replace the site's whole card, so they bring its picture along.
      const images = hasImage(shared)
        ? [shareImage(shared)]
        : ((await parent).openGraph?.images ?? undefined);
      metadata.openGraph = {
        title,
        description,
        siteName: "openJII",
        type: "article",
        url: canonical,
        images,
      };
      metadata.twitter = { card: "summary_large_image", title, description, images };
    }

    return metadata;
  });
}

// The layout builds a locale ahead only when the build can read the CMS; without one, Next still
// calls this, with no locale. A post published later renders on its first visit.
export async function generateStaticParams({ params }: { params: { locale?: string } }) {
  if (!params.locale) {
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
  const { isEnabled: preview } = await draftMode();
  const { t } = await initTranslations({ locale });
  const { blogPost, landingPage } = await getBlogDetailData(locale, slug, preview);
  const relatedPosts = blogPost?.relatedBlogPostsCollection?.items.filter(
    (post): post is NonNullable<typeof post> => !!post?.slug,
  );
  const isFeatured = Boolean(
    blogPost?.slug && landingPage?.featuredBlogPost?.slug === blogPost.slug,
  );

  if (!blogPost) {
    notFound();
  }

  if (await isPublicSiteLaunched(locale)) {
    return <PublicArticle article={blogPost} locale={locale} preview={preview} />;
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
          <ArticleTileGrid articles={relatedPosts} locale={locale} />
        </Container>
      )}
    </div>
  );
}
