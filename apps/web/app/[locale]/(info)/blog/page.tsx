import type { Metadata } from "next";
import { unstable_cache } from "next/cache";
import { draftMode } from "next/headers";
import Link from "next/link";
import { notFound } from "next/navigation";
import { cache } from "react";
import { ArticleHero } from "~/components/cms/article/article-hero";
import { ArticleTileGrid } from "~/components/cms/article/article-title-grid";
import { PublicBlog } from "~/components/cms/article/public-blog";
import { isPublicSiteLaunched } from "~/components/cms/public-home/load-public-home";
import { Container } from "~/components/cms/shared/container";
import { PUBLISHED_CONTENT_SECONDS } from "~/lib/cms-cache";
import { getContentfulClients } from "~/lib/contentful";
import { withoutUnpublishedLinks } from "~/lib/contentful-partial";
import { safeMetadata } from "~/lib/safe-metadata";

import { defaultLocale } from "@repo/i18n/config";
import initTranslations from "@repo/i18n/server";

interface LandingPageProps {
  params: Promise<{
    locale: string;
  }>;
}

async function fetchBlog(locale: string, preview: boolean) {
  const { previewClient, client } = await getContentfulClients();
  return withoutUnpublishedLinks(
    (preview ? previewClient : client).pageBlog({
      locale,
      limit: 100,
      order: "publishedDate_DESC",
      preview,
    }),
  );
}

const getPublishedBlog = unstable_cache(
  (locale: string) => fetchBlog(locale, false),
  ["pageBlog"],
  {
    revalidate: PUBLISHED_CONTENT_SECONDS,
  },
);

const getBlogData = cache(async (locale: string, preview: boolean) => {
  const blogData = await (preview ? fetchBlog(locale, true) : getPublishedBlog(locale));
  return {
    page: blogData.pageLandingCollection?.items[0],
    posts: blogData.pageBlogPostCollection?.items,
  };
});

export function generateMetadata({ params }: LandingPageProps): Promise<Metadata> {
  return safeMetadata(async () => {
    const { locale } = await params;
    const { isEnabled: preview } = await draftMode();
    const { page } = await getBlogData(locale, preview);

    const canonical = `/${locale}/blog`;
    const metadata: Metadata = {
      alternates: {
        canonical,
        // Only the default locale is guaranteed while locale availability is request-time flagged.
        languages: { [defaultLocale]: `/${defaultLocale}/blog` },
      },
    };
    if (page?.seoFields) {
      metadata.title = page.seoFields.pageTitle;
      metadata.description = page.seoFields.pageDescription;
      metadata.robots = {
        follow: !page.seoFields.nofollow,
        index: !page.seoFields.noindex,
      };
    }

    return metadata;
  });
}

export default async function Page({ params }: LandingPageProps) {
  const { locale } = await params;
  const { isEnabled: preview } = await draftMode();
  const { t } = await initTranslations({ locale });

  const { page, posts } = await getBlogData(locale, preview);

  if (!page) {
    notFound();
  }

  if (await isPublicSiteLaunched(locale)) {
    return (
      <PublicBlog
        featured={page.featuredBlogPost}
        posts={posts ?? []}
        photo={page.openingPhoto}
        photoAlt={page.openingPhotoAlt}
        locale={locale}
        preview={preview}
      />
    );
  }

  let filteredPosts = (posts ?? []).filter((post) => post !== null);

  // Filter out the featured post from the grid of posts
  if (page.featuredBlogPost?.slug) {
    filteredPosts = filteredPosts.filter((post) => post.slug !== page.featuredBlogPost?.slug);
  }

  // Always cap at 6
  filteredPosts = filteredPosts.slice(0, 6);

  if (filteredPosts.length === 0) {
    return;
  }

  return (
    <div className="from-primary/40 via-background to-background relative isolate min-h-screen overflow-hidden bg-gradient-to-br">
      {/* Background skew block */}
      <div
        aria-hidden="true"
        className="shadow-primary/10 ring-primary/20 bg-background absolute inset-y-0 right-1/2 -z-10 -mr-96 w-[200%] origin-top-right skew-x-[-30deg] shadow-xl ring-1 sm:-mr-80 lg:-mr-96"
      />

      <div className="py-20">
        {page.featuredBlogPost && (
          <Container>
            <Link href={`/${locale}/blog/${page.featuredBlogPost.slug}`}>
              <ArticleHero article={page.featuredBlogPost} isFeatured={true} />
            </Link>
          </Container>
        )}

        <Container className="mt-8">
          <h2 className="mb-4 text-2xl font-medium md:mb-6 md:text-3xl">
            {t("landingPage.latestArticles")}
          </h2>
          <ArticleTileGrid
            className="md:grid-cols-2 lg:grid-cols-3"
            articles={filteredPosts}
            locale={locale}
          />
        </Container>
      </div>
    </div>
  );
}
