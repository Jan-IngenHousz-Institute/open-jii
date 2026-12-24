// Counted as the column counts them.
const MAX_LENGTH = 300;

const sentences = new Intl.Segmenter("en", { granularity: "sentence" });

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
 * The whole sentences around `quote` in the question, so that a "not" stays with what it is about.
 * Null when the question does not hold the quote. Nothing but the researcher's own words can come
 * out of this, whatever the model puts in.
 */
export function sentencesAround(question: string, quote: string): string | null {
  const text = inOneLine(question);
  const sought = evened(quote);
  const start = withPlainQuotes(text).indexOf(sought);
  if (!sought || start === -1) return null;
  // Two sentences with the same words can disagree, so everything up to the last one is kept.
  const end = withPlainQuotes(text).lastIndexOf(sought) + sought.length;
  return [...sentences.segment(text)]
    .filter(({ segment, index }) => index < end && index + segment.length > start)
    .map(({ segment }) => segment)
    .join("")
    .trim();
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
  return null;
}
