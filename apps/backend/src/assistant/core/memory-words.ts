/** The most characters a memory may hold, counted as its column counts them. */
export const MEMORY_MAX_LENGTH = 300;

// A bare "yes" rests on what the assistant said before it, so it says nothing by itself.
const MIN_WORDS = 2;

const graphemes = new Intl.Segmenter("en", { granularity: "grapheme" });
const words = new Intl.Segmenter("en", { granularity: "word" });
const sentences = new Intl.Segmenter("en", { granularity: "sentence" });

const UUID = /[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}/i;
const EMAIL = /[^\s@]+@[^\s@]+\.[^\s@]+/;
const LINK = /\b[a-z][a-z0-9+.-]*:\/\/|\bwww\.|\b[a-z0-9-]+\.[a-z]{2,}\//i;

const APOSTROPHES = /[‘’‚‛ʼ`´]/g;
const AROUND = String.raw`\p{Ps}\p{Pe}\p{Pi}\p{Pf}"'`;
/** What may stand between a white space and the first or after the last copied word. */
const FREE_BEFORE = new RegExp(`(?:^|\\s|—)[${AROUND}]*$`, "u");
const FREE_AFTER = new RegExp(`^[.,;:!?…${AROUND}]*(?:\\s|—|$)`, "u");
/** A sign that belongs to the copied words although a space parts them, as in "€ 5" or "in %". */
const SIGN_BEFORE = /(?:[\p{Sm}\p{Sc}]\s+.|\S[^\S\n]+\p{Pd}\s+\p{N})$/su;
const SIGN_AFTER = new RegExp(
  `^\\s+(?:[^\\s\\p{L}\\p{N}\\p{M}\\p{Pd}${AROUND}]|\\p{Pd}\\s*\\p{N})`,
  "u",
);
const NEXT_BULLET = /^\s*\n\s*[*•·]\s/;
/** Languages that put no spaces between words. */
const UNSPACED =
  /[\p{scx=Han}\p{scx=Hiragana}\p{scx=Katakana}\p{scx=Thai}\p{scx=Lao}\p{scx=Khmer}\p{scx=Myanmar}]/u;

const ABBREVIATED = /(?:^|\P{L})(?:\p{L}|approx|bijv|bzw|ca|vs)\.\s*$/iu;
const OPEN_LINE = /[^\s.!?…]\s*\n\s*$/;
const LOWER_CASE = new RegExp(`^\\s*[${AROUND}]*\\p{Ll}`, "u");
const COLON = /:\s*$/;
const BULLET = /^\s*[\p{Pd}*•·]\s/u;
const LIST = /:\s*\n\s*[\p{Pd}*•·]\s/u;

/** What takes a statement back in English, Dutch and German, without accents and apostrophes. */
const NEGATIONS = new Set([
  ...["not", "no", "none", "nothing", "never", "without", "cannot", "neither", "nor"],
  ...["avoid", "stop", "except", "instead", "unless"],
  ...["dont", "doesnt", "didnt", "isnt", "arent", "wasnt", "werent", "wont", "wouldnt"],
  ...["cant", "couldnt", "shouldnt", "havent", "hasnt", "hadnt", "mustnt", "neednt", "aint"],
  ...["niet", "niets", "geen", "nooit", "zonder", "vermijd", "behalve", "tenzij"],
  ...["plaats", "nicht", "nichts", "nie", "niemals", "ohne", "weder", "vermeide"],
  ...["vermeiden", "außer", "ausser", "statt", "anstatt"],
  ...["kein", "keine", "keinen", "keinem", "keiner", "keines"],
]);

/** These turn around only what follows them, up to the next "and". */
const FORGETTING = new Set(["forget", "vergeet", "vergiss"]);
const JOINING = new Set(["and", "en", "und"]);

interface Span {
  start: number;
  end: number;
}

interface Word extends Span {
  letters: string;
}

export type FoundWords = { text: string } | { refusal: string };

/** Evens out what a copy may change: white space, Unicode form, and kinds of quotes. */
const evened = (text: string) =>
  text
    .normalize("NFC")
    .replace(/\s+/g, " ")
    .replace(APOSTROPHES, "'")
    .replace(/[“”„‟«»]/g, '"');

export const saysTheSame = (one: string, other: string): boolean => evened(one) === evened(other);

/**
 * The part of the question that `quote` repeats, cut from the question itself. Nothing but the
 * researcher's own words can come out of this, whatever the model puts in. `isKept` says whether
 * they are to be remembered, and so must not mean the opposite on their own.
 */
export function wordsFrom(question: string, quote: string, isKept: boolean): FoundWords {
  const segments = [...words.segment(question.replace(APOSTROPHES, "'"))];
  const edges = new Set(segments.map(({ index }) => index)).add(question.length);
  const spoken = segments.flatMap(({ segment, index, isWordLike }) =>
    isWordLike ? [{ start: index, end: index + segment.length }] : [],
  );
  // The end of a sentence says nothing, but "Separate them with ." does.
  const copy = quote.trim().replace(/(?<=[^\s.!?…。！？])[.!?…。！？]+$/u, "");

  const occurring = occurrences(question, copy);
  if (occurring.length === 0) {
    return {
      refusal:
        "These words are not in the researcher's current question. Copy them exactly, with every sign. Text from anywhere else cannot be remembered.",
    };
  }
  const matches = occurring.filter((match) => !isCut(question, match, edges));
  if (matches.length === 0) {
    return {
      refusal:
        "This leaves out a sign or a part of a word right next to the words you copied. Copy that too.",
    };
  }
  const [match] = matches;
  if (spoken.filter((word) => isWithin(word, match)).length < MIN_WORDS) {
    return {
      refusal:
        "One word is not enough. Copy the whole statement, or ask the researcher to say it in a sentence.",
    };
  }
  const said = spoken.map((word) => ({ ...word, letters: lettersOf(question, word) }));
  const start = said.find((word) => isWithin(word, match));
  if (isKept && start && FORGETTING.has(start.letters)) {
    return {
      refusal:
        "A request to forget something is not kept. Remove the item, and copy only words that say how the researcher works.",
    };
  }
  const joining = said.filter(({ letters }) => JOINING.has(letters));
  const isForgotten = (word: Span, found: Span) =>
    word.end <= found.start &&
    !joining.some((between) => isWithin(between, { start: word.end, end: found.start }));
  const isTurnedAround = sentencesOf(question, said).some((sentence) => {
    const own = said.filter((word) => isWithin(word, sentence));
    const near = matches.filter(
      (found) => found.start < sentence.end && found.end > sentence.start,
    );
    return turningIn(question, own).some((word) =>
      near.some((found) =>
        FORGETTING.has(word.letters) ? isForgotten(word, found) : !isWithin(word, found),
      ),
    );
  });
  if (isKept && isTurnedAround) {
    return {
      refusal:
        "The same sentence holds a word such as “not” outside the words you copied, so they can mean the opposite. Copy the whole sentence.",
    };
  }
  return { text: question.slice(match.start, match.end).replace(/\s+/g, " ").toWellFormed() };
}

/** Why the text cannot be kept, or null when it can. */
export function refusalFor(text: string): string | null {
  if ([...text].length > MEMORY_MAX_LENGTH) {
    return `This is longer than ${MEMORY_MAX_LENGTH} characters. Copy only the words that say how the researcher works.`;
  }
  const plain = text.normalize("NFKC");
  if (UUID.test(plain) || EMAIL.test(plain) || LINK.test(plain)) {
    return "Ids, email addresses and links are never remembered.";
  }
  return null;
}

function occurrences(question: string, copy: string): Span[] {
  const sought = evened(copy);
  if (!sought) return [];
  let text = "";
  // For each character of the text, the place in the question that it came from.
  const places: Span[] = [];
  for (const { segment, index } of graphemes.segment(question)) {
    const added = evened(segment);
    if (added === " " && text.endsWith(" ")) continue;
    text += added;
    const place = { start: index, end: index + segment.length };
    places.push(...Array.from<Span>({ length: added.length }).fill(place));
  }
  const found: Span[] = [];
  for (let at = text.indexOf(sought); at !== -1; at = text.indexOf(sought, at + 1)) {
    found.push({ start: places[at].start, end: places[at + sought.length - 1].end });
  }
  return found;
}

/** Whether something is left out that belongs to the first or the last word. */
function isCut(question: string, { start, end }: Span, edges: Set<number>): boolean {
  const before = question.slice(0, start);
  const after = question.slice(end);
  const isFree = (at: number, isApart: boolean) =>
    UNSPACED.test(question.slice(Math.max(0, at - 1), at + 1)) ? edges.has(at) : isApart;
  return (
    !isFree(start, FREE_BEFORE.test(before)) ||
    !isFree(end, FREE_AFTER.test(after)) ||
    SIGN_BEFORE.test(question.slice(0, start + 1)) ||
    (SIGN_AFTER.test(after) && !NEXT_BULLET.test(after))
  );
}

const isWithin = (inner: Span, outer: Span) => inner.start >= outer.start && inner.end <= outer.end;

/** The word without its case, accents and apostrophes. */
const lettersOf = (question: string, { start, end }: Span) =>
  question
    .slice(start, end)
    .toLowerCase()
    .normalize("NFD")
    .replace(/[^a-zß]/g, "");

/** The words of one sentence that can turn it around. */
const turningIn = (question: string, sentence: Word[]) =>
  sentence.filter(({ letters, end }, position) => {
    // "No, use German" answers what was said before and takes nothing back.
    const isAnswer = position === 0 && letters === "no" && question[end] === ",";
    return (NEGATIONS.has(letters) && !isAnswer) || FORGETTING.has(letters);
  });

function sentencesOf(question: string, said: Word[]): Span[] {
  const joined: Span[] = [];
  for (const { segment, index } of sentences.segment(question)) {
    const last = joined.at(-1);
    if (last && goesOn(question, last, segment, said)) last.end = index + segment.length;
    else joined.push({ start: index, end: index + segment.length });
  }
  return joined;
}

/** Whether an abbreviation or a line break split `next` from its sentence. */
function goesOn(question: string, sentence: Span, next: string, said: Word[]): boolean {
  const before = question.slice(sentence.start, sentence.end);
  if (ABBREVIATED.test(before)) return true;
  const isOpen = OPEN_LINE.test(before);
  if (isOpen && LOWER_CASE.test(next)) return true;
  const isListed = LIST.test(before) && BULLET.test(next);
  if (!isOpen && !isListed) return false;
  // "Do not:" reaches over the list below it, and "My habits:" leaves each item on its own.
  const own = said.filter((word) => isWithin(word, sentence));
  const turning = turningIn(question, own);
  const isUnfinished = COLON.test(before) || turning.at(-1) === own.at(-1);
  return turning.length > 0 && (isListed || isUnfinished);
}
