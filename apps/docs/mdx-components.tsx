import { Mermaid } from "@/components/mermaid";
import { PlatformCta } from "@/components/platform-cta";
import { PlatformLink } from "@/components/platform-link";
import { StarterWorkbookLink } from "@/components/starter-workbook-link";
import defaultMdxComponents from "fumadocs-ui/mdx";
import type { MDXComponents } from "mdx/types";
import type { ComponentProps } from "react";

const PageImage = defaultMdxComponents.img;

/** Every portrait picture in the docs is a screen of the phone app. The build adds the size. */
function isPhoneScreen(src: unknown): boolean {
  if (typeof src !== "object" || src === null || !("width" in src && "height" in src)) return false;
  return Number(src.height) > Number(src.width) * 1.5;
}

function DocsImage(props: ComponentProps<typeof PageImage>) {
  const className = isPhoneScreen(props.src) ? "phone-screen" : props.className;
  return <PageImage {...props} className={className} />;
}

export function getMDXComponents(components?: MDXComponents): MDXComponents {
  return {
    ...defaultMdxComponents,
    img: DocsImage,
    Mermaid,
    PlatformCta,
    PlatformLink,
    StarterWorkbookLink,
    ...components,
  };
}
