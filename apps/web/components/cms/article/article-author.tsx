"use client";

import {
  useContentfulInspectorMode,
  useContentfulLiveUpdates,
} from "@contentful/live-preview/react";
import type { FC } from "react";

import type { ReferencePageBlogPostFieldsFragment } from "@repo/cms/lib/__generated/sdk";

import { CtfImage } from "../contentful/ctf-image";

interface ArticleAuthorProps {
  article: ReferencePageBlogPostFieldsFragment;
  noAvatar?: boolean;
  isTile?: boolean;
}

export const ArticleAuthor: FC<ArticleAuthorProps> = ({
  article,
  noAvatar = false,
  isTile = false,
}) => {
  const { author } = useContentfulLiveUpdates(article);
  const inspectorProps = useContentfulInspectorMode({
    entryId: author?.sys.id,
  });

  return (
    <div className="flex items-center">
      <div
        className={`${noAvatar ? "mr-0" : "mr-2"} overflow-hidden rounded-full`}
        {...inspectorProps({ fieldId: "avatar" })}
      >
        {author?.avatar && !noAvatar && (
          <CtfImage
            nextImageProps={{
              width: 52,
              height: 52,
              sizes: undefined,
              placeholder: undefined,
              className: "object-cover aspect-square",
            }}
            {...author.avatar}
          />
        )}
      </div>
      <div className="flex flex-col">
        <span className="text-gray600 leading-none" {...inspectorProps({ fieldId: "name" })}>
          {author?.name}
        </span>
        {author?.profession && !noAvatar && (
          <span
            className={`mt-1 text-sm ${isTile ? "text-muted-foreground" : "text-muted-foreground"}`}
            {...inspectorProps({ fieldId: "profession" })}
          >
            {author.profession}
          </span>
        )}
      </div>
    </div>
  );
};
