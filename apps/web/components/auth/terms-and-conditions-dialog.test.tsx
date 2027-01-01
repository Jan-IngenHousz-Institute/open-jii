import { paragraph, richText } from "@/test/public-home-fixtures";
import { render, screen } from "@/test/test-utils";
import { draftMode } from "next/headers";
import { describe, expect, it, vi, beforeEach } from "vitest";

import { TermsAndConditionsDialog } from "./terms-and-conditions-dialog";

vi.mock("~/env", () => ({
  env: { NEXT_PUBLIC_API_URL: "https://api.example.org", CONTENTFUL_SPACE_ID: "fixture" },
}));

const { mockClient, mockPreviewClient } = vi.hoisted(() => ({
  mockClient: { pageTermsAndConditions: vi.fn() },
  mockPreviewClient: { pageTermsAndConditions: vi.fn() },
}));

vi.mock("~/lib/contentful", () => ({
  getContentfulClients: vi.fn().mockResolvedValue({
    client: mockClient,
    previewClient: mockPreviewClient,
  }),
}));

vi.mock("~/components/cms/terms-and-conditions", () => ({
  TermsAndConditionsTitle: (props: { termsAndConditions?: { title?: string } }) => (
    <div data-testid="cms-title">{props.termsAndConditions?.title ?? "No title"}</div>
  ),
  TermsAndConditionsContent: (props: { termsAndConditions?: { content?: { json: unknown } } }) => (
    <div data-testid="cms-content">{JSON.stringify(props.termsAndConditions?.content?.json)}</div>
  ),
}));

describe("TermsAndConditionsDialog", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("returns CMS title and content when query succeeds", async () => {
    mockClient.pageTermsAndConditions.mockResolvedValue({
      pageTermsAndConditionsCollection: {
        items: [{ title: "Terms", content: richText(paragraph("Body")) }],
      },
    });

    const result = await TermsAndConditionsDialog({ locale: "en-US" });

    render(<>{result.title}</>);
    expect(screen.getByText("Terms")).toBeInTheDocument();

    render(<>{result.content}</>);
    expect(screen.getByText(/Body/)).toBeInTheDocument();
  });

  it("uses the published document and its own version for registration, even in draft mode", async () => {
    vi.mocked(draftMode).mockResolvedValue({ isEnabled: true } as never);
    mockClient.pageTermsAndConditions.mockResolvedValue({
      pageTermsAndConditionsCollection: {
        items: [
          {
            title: "Terms",
            content: {
              json: {
                nodeType: "document",
                content: [
                  {
                    nodeType: "paragraph",
                    content: [{ nodeType: "text", value: "Eerste versie" }],
                  },
                ],
              },
            },
            sys: { id: "terms1", environmentId: "master", publishedAt: "2026-03-01T09:00:00Z" },
          },
        ],
      },
    });
    const result = await TermsAndConditionsDialog({ locale: "nl-NL", publishedOnly: true });
    expect(result.version).toBe("master:terms1:nl-NL:2026-03-01T09:00:00.000Z");
    expect(mockClient.pageTermsAndConditions).toHaveBeenCalledWith({
      locale: "nl-NL",
      preview: false,
      useFallbackLocale: false,
    });
    vi.mocked(draftMode).mockResolvedValue({ isEnabled: false } as never);
  });

  it("does not offer a version when the published document only contains whitespace", async () => {
    mockClient.pageTermsAndConditions.mockResolvedValue({
      pageTermsAndConditionsCollection: {
        items: [
          {
            sys: { id: "terms1", environmentId: "master", publishedAt: "2026-03-01T09:00:00Z" },
            content: {
              json: {
                nodeType: "document",
                content: [{ nodeType: "paragraph", content: [{ nodeType: "text", value: "   " }] }],
              },
            },
          },
        ],
      },
    });
    const result = await TermsAndConditionsDialog({ locale: "nl-NL", publishedOnly: true });
    expect(result.version).toBeNull();
  });

  it("records English when the requested translation is missing", async () => {
    mockClient.pageTermsAndConditions
      .mockResolvedValueOnce({ pageTermsAndConditionsCollection: { items: [{ content: null }] } })
      .mockResolvedValueOnce({
        pageTermsAndConditionsCollection: {
          items: [
            {
              sys: { id: "terms1", environmentId: "master", publishedAt: "2026-03-01T09:00:00Z" },
              content: {
                json: {
                  nodeType: "document",
                  content: [{ nodeType: "text", value: "English text" }],
                },
              },
            },
          ],
        },
      });
    const result = await TermsAndConditionsDialog({ locale: "de-DE", publishedOnly: true });
    expect(result.version).toBe("master:terms1:en-US:2026-03-01T09:00:00.000Z");
    expect(mockClient.pageTermsAndConditions).toHaveBeenLastCalledWith({
      locale: "en-US",
      preview: false,
      useFallbackLocale: false,
    });
  });

  it("uses previewClient in draft mode", async () => {
    vi.mocked(draftMode).mockResolvedValueOnce({ isEnabled: true } as never);

    mockPreviewClient.pageTermsAndConditions.mockResolvedValue({
      pageTermsAndConditionsCollection: {
        items: [{ title: "Preview", content: richText(paragraph("Draft")) }],
      },
    });

    const result = await TermsAndConditionsDialog({ locale: "en-US" });

    render(<>{result.title}</>);
    expect(screen.getByText("Preview")).toBeInTheDocument();
    expect(mockPreviewClient.pageTermsAndConditions).toHaveBeenCalledWith({
      locale: "en-US",
      preview: true,
    });
  });

  it("returns fallback on error", async () => {
    mockClient.pageTermsAndConditions.mockRejectedValue(new Error("fail"));

    const result = await TermsAndConditionsDialog({ locale: "en-US" });

    expect(result.title).toBe("registration.termsAndConditions");
    render(<>{result.content}</>);
    expect(screen.getByText("errors.termsUnavailable")).toBeInTheDocument();
  });

  it.each([
    ["no entry", []],
    ["an entry that is not published", [null]],
    ["an entry without a text", [{ title: "Terms", content: null }]],
    ["an entry with an empty text", [{ title: "Terms", content: richText(paragraph(" ")) }]],
  ])("leads to the terms page when the answer holds %s", async (_name, items) => {
    mockClient.pageTermsAndConditions.mockResolvedValue({
      pageTermsAndConditionsCollection: { items },
    });

    const { title, content } = await TermsAndConditionsDialog({ locale: "en-US" });

    expect(title).toBe("registration.termsAndConditions");
    render(<>{content}</>);
    expect(screen.getByRole("link", { name: "registration.termsAndConditions" })).toHaveAttribute(
      "href",
      "/en-US/terms-and-conditions",
    );
  });

  it.each([false, true])(
    "leads to the terms page without a version on timeout (publishedOnly=%s)",
    async (publishedOnly) => {
      vi.useFakeTimers();
      mockClient.pageTermsAndConditions.mockReturnValue(new Promise(() => undefined));
      const dialog = TermsAndConditionsDialog({ locale: "de-DE", publishedOnly });
      await vi.advanceTimersByTimeAsync(2000);
      vi.useRealTimers();

      const { content, version } = await dialog;
      expect(version).toBeNull();
      render(<>{content}</>);
      expect(screen.getByText("errors.termsUnavailable")).toBeInTheDocument();
      const link = screen.getByRole("link", { name: "registration.termsAndConditions" });
      expect(link).toHaveAttribute("href", "/de-DE/terms-and-conditions");
      expect(link).toHaveAttribute("target", "_blank");
    },
  );

  it("passes locale to Contentful", async () => {
    mockClient.pageTermsAndConditions.mockResolvedValue({
      pageTermsAndConditionsCollection: { items: [{ title: "DE" }] },
    });

    await TermsAndConditionsDialog({ locale: "de-DE" });

    expect(mockClient.pageTermsAndConditions).toHaveBeenCalledWith({
      locale: "de-DE",
      preview: false,
    });
  });
});
