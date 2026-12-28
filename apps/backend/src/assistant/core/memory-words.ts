// Counted as the column counts them.
const MAX_LENGTH = 300;

const MIN_WORDS = 2;

const sentences = new Intl.Segmenter("en", { granularity: "sentence" });
const words = new Intl.Segmenter("en", { granularity: "word" });

const UUID = /[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}/i;
const EMAIL = /[^\s@]+@[^\s@]+\.[^\s@]+/;
const LINK = /\b[a-z][a-z0-9+.-]*:\/\/|\bwww\.|\b[a-z0-9-]+\.[a-z]{2,}\//i;

// Without line breaks, because the segmenter ends a sentence at each one.
const inOneLine = (text: string) => text.normalize("NFC").replace(/\s+/g, " ").trim();
// One character for one, so a place in the result is the same place in the text.
const withPlainQuotes = (text: string) => text.replace(/[‘’]/g, "'").replace(/[“”„]/g, '"');
const evened = (text: string) => withPlainQuotes(inOneLine(text));

export const saysTheSame = (one: string, other: string): boolean => evened(one) === evened(other);

/**
 * The whole sentences that hold `quote` in the question, so that a "not" stays with what it is
 * about. Two of them with the same words can disagree, so each one is kept.
 * Null when the question does not hold the quote. Nothing but the researcher's own words can come
 * out of this, whatever the model puts in.
 */
export function sentencesAround(question: string, quote: string): string | null {
  const text = inOneLine(question);
  const sought = evened(quote);
  if (!sought) return null;
  const plain = withPlainQuotes(text);
  const starts: number[] = [];
  for (let at = plain.indexOf(sought); at !== -1; at = plain.indexOf(sought, at + 1)) {
    starts.push(at);
  }
  const holds = ({ segment, index }: Intl.SegmentData) =>
    starts.some((start) => index < start + sought.length && index + segment.length > start);
  const kept = [...sentences.segment(text)].filter(holds).map(({ segment }) => segment);
  return kept.join("").trim() || null;
}

/** Why the text cannot be kept, or null when it can. */
export function refusalFor(text: string): string | null {
  if ([...text].length > MAX_LENGTH) {
    return `The whole sentence is kept, and this one is longer than ${MAX_LENGTH} characters. Ask the researcher to say it in a short sentence.`;
  }
  const plain = text.normalize("NFKC");
  if (UUID.test(plain) || EMAIL.test(plain) || LINK.test(plain)) {
    return "The whole sentence is kept, and this one holds an id, an email address or a link. Those are never remembered. Ask the researcher to say it without.";
  }
  if ([...words.segment(text)].filter(({ isWordLike }) => isWordLike).length < MIN_WORDS) {
    return `The whole sentence is kept, and this one has fewer than ${MIN_WORDS} words, so it says too little later. Ask the researcher to say it in a full sentence.`;
  }
  return null;
}
