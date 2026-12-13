export const publicMediaDirectory = "public/media/walkthrough";
export const maxMediaBytes = 4 * 1024 * 1024;
export const viewport = { width: 1280, height: 800 };
export interface Chapter {
  title: string;
  seconds: number;
}

export function assertRecordingWorkspace(files: string[]) {
  if (
    files.some((file) => file === ".env" || (file.startsWith(".env.") && file !== ".env.example"))
  )
    throw new Error(
      "Use a clean worktree without environment files; the recorder supplies isolated local settings",
    );
}
export function assertMediaBudget(sizes: number[], duration: number) {
  if (!Number.isFinite(duration) || duration < 90 || duration > 150)
    throw new Error("The walkthrough must last 90 to 150 seconds");
  if (
    sizes.length !== 2 ||
    sizes.some((size) => !Number.isInteger(size) || size < 1 || size > maxMediaBytes)
  )
    throw new Error("Published videos exceed the 4 MiB per-file size cap");
}
export function timestamp(seconds: number) {
  if (!Number.isFinite(seconds) || seconds < 0) throw new Error("Invalid chapter time");
  return new Date(Math.round(seconds * 1000)).toISOString().slice(11, 23);
}
export function chapterVtt(chapters: Chapter[], duration: number) {
  if (!chapters.length || chapters[0].seconds !== 0 || !Number.isFinite(duration) || duration <= 0)
    throw new Error("Chapters must start at zero");
  return `WEBVTT\n\n${chapters
    .map((chapter, index) => {
      const end = chapters[index + 1]?.seconds ?? duration;
      if (
        !chapter.title.trim() ||
        chapter.title.includes("\n") ||
        end <= chapter.seconds ||
        end > duration
      )
        throw new Error("Chapters must be ordered within the recording");
      return `${index + 1}\n${timestamp(chapter.seconds)} --> ${timestamp(end)}\n${chapter.title}\n`;
    })
    .join("\n")}`;
}
function chapterMarkdown(chapters: Chapter[]) {
  return chapters
    .map((chapter) => `- ${timestamp(chapter.seconds).slice(3, 8)} ${chapter.title}.`)
    .join("\n");
}

export function updateGuideChapters(guide: string, chapters: Chapter[]) {
  const marker = "<!-- walkthrough-chapters:start -->";
  const end = "<!-- walkthrough-chapters:end -->";
  if (!guide.includes(marker) || !guide.includes(end))
    throw new Error("User guide needs the walkthrough chapter markers");
  return (
    guide.split(marker)[0] +
    `${marker}\n\n${chapterMarkdown(chapters)}\n\n${end}` +
    guide.split(end)[1]
  );
}
