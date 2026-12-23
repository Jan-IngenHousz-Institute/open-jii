import type { TopLevelBlock } from "@contentful/rich-text-types";
import type { ReactNode } from "react";

import { hasImage } from "../public-home/public-photo";
import { ReadingFigure } from "./reading-figure";
import type { ReadingMedia } from "./reading-parts";

interface MediaGroupProps {
  media: ReadingMedia[];
  caption: TopLevelBlock | null;
  renderBlocks: (blocks: TopLevelBlock[]) => ReactNode;
}

const ratioOf = ({ entry: { image } }: ReadingMedia) =>
  hasImage(image) ? image.width / image.height : 1;

/** Two to a row, and the first of an odd number on a row of its own. */
const rowsOf = (media: ReadingMedia[]) => {
  const start = media.length % 2;
  const rows = start ? [media.slice(0, 1)] : [];
  for (let index = start; index < media.length; index += 2)
    rows.push(media.slice(index, index + 2));
  return rows;
};

/** A video or a picture of its own, or pictures that belong together, side by side on a wide screen. */
export function MediaGroup({ media, caption, renderBlocks }: MediaGroupProps) {
  const shared = caption && renderBlocks([caption]);
  const figure = (item: ReadingMedia, isInRow: boolean) =>
    item.entry.image && (
      <ReadingFigure
        key={item.entry.sys.id}
        media={item.entry.image}
        dark={item.dark?.image}
        caption={media.length === 1 ? (shared ?? item.entry.caption) : item.entry.caption}
        sizes={isInRow ? "(min-width: 760px) 34vw, 100vw" : undefined}
        className={media.length === 1 ? "my-4" : undefined}
        // Widths after the shapes of the pictures give both the same height.
        style={isInRow ? { flex: `${ratioOf(item)} 1 0` } : undefined}
      />
    );
  if (media.length === 1) return figure(media[0], false);

  return (
    <div className="my-4 grid gap-5">
      {rowsOf(media).map((row) => (
        <div
          key={row[0].entry.sys.id}
          className="grid gap-5 min-[760px]:flex min-[760px]:items-start"
        >
          {row.map((item) => figure(item, row.length > 1))}
        </div>
      ))}
      {shared && (
        <div className="text-muted-foreground max-w-[44em] text-[0.95rem] leading-normal">
          {shared}
        </div>
      )}
    </div>
  );
}
