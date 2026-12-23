import { paragraph, richText } from "@/test/public-home-fixtures";
import { renderPublic } from "@/test/public-site";
import { fireEvent, screen } from "@/test/test-utils";
import { describe, expect, it, vi } from "vitest";
import { PublicBlog } from "~/components/cms/article/public-blog";
import { PublicFaq } from "~/components/cms/public-faq";

import type {
  PageFaqFieldsFragment,
  ReferencePageBlogPostFieldsFragment,
} from "@repo/cms/lib/__generated/sdk";

vi.unmock("@repo/i18n");
vi.unmock("@repo/i18n/client");

const photo = {
  __typename: "Asset" as const,
  sys: { id: "photo" },
  title: "Field",
  description: "A field of barley",
  url: "https://images.ctfassets.net/space/field.jpg",
  width: 3200,
  height: 2000,
  contentType: "image/jpeg",
};
const question = (id: string, answer: unknown) => ({ sys: { id }, question: id, answer });
const faq = {
  sys: { id: "faq" },
  title: "Questions",
  openingPhoto: photo,
  questionsCollection: {
    items: [
      question("Answered?", richText(paragraph("Yes."))),
      question("No answer?", null),
      question("Empty answer?", richText(paragraph(" "))),
    ],
  },
} as unknown as PageFaqFieldsFragment;
const post = {
  sys: { id: "post" },
  slug: "a-post",
  title: "A post",
} as unknown as ReferencePageBlogPostFieldsFragment;

/** What is pulled up over the end of the opening photo. */
const raised = (container: HTMLElement) => container.querySelectorAll('[class*="-mt-"]').length;

describe("what follows an opening photo", () => {
  it.each([
    ["the questions", <PublicFaq key="faq" faq={faq} locale="en-US" />],
    [
      "the lead story",
      <PublicBlog
        key="blog"
        featured={post}
        posts={[]}
        photo={photo}
        locale="en-US"
        preview={false}
      />,
    ],
  ])("lifts %s over the photo, and not over the title when the photo fails", (_name, page) => {
    const { container } = renderPublic(page);
    expect(raised(container)).toBe(1);

    fireEvent.error(screen.getByAltText("A field of barley"));

    expect(container.querySelector("[data-public-opening]")).toHaveAttribute(
      "data-public-opening",
      "page",
    );
    expect(raised(container)).toBe(0);
  });
});

describe("the questions", () => {
  it("leave out one without an answer", () => {
    renderPublic(<PublicFaq faq={faq} locale="en-US" />);
    expect(screen.getByText("Answered?")).toBeInTheDocument();
    expect(screen.queryByText(/No answer|Empty answer/)).not.toBeInTheDocument();
  });
});
