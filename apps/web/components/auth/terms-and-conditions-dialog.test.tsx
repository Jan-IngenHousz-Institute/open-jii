import { paragraph, richText } from "@/test/public-home-fixtures";
import { render, screen } from "@/test/test-utils";
import { draftMode } from "next/headers";
import { describe, expect, it, vi, beforeEach } from "vitest";

import { TermsAndConditionsDialog } from "./terms-and-conditions-dialog";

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

  it("leads to the terms page when Contentful does not answer in time", async () => {
    vi.useFakeTimers();
    mockClient.pageTermsAndConditions.mockReturnValue(new Promise(() => undefined));
    const dialog = TermsAndConditionsDialog({ locale: "de-DE" });
    await vi.advanceTimersByTimeAsync(2000);
    vi.useRealTimers();

    render(<>{(await dialog).content}</>);
    expect(screen.getByText("errors.termsUnavailable")).toBeInTheDocument();
    const link = screen.getByRole("link", { name: "registration.termsAndConditions" });
    expect(link).toHaveAttribute("href", "/de-DE/terms-and-conditions");
    expect(link).toHaveAttribute("target", "_blank");
  });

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
