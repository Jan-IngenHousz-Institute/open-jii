import { refusalFor, saysTheSame, wordsFrom } from "./memory-words";

const found = (question: string, quote: string, isKept = true) => {
  const result = wordsFrom(question, quote, isKept);
  return "text" in result ? result.text : null;
};
const refused = (question: string, quote: string) => {
  const result = wordsFrom(question, quote, true);
  return "refusal" in result ? result.refusal : null;
};

describe("wordsFrom", () => {
  it.each([
    ["line breaks", "I use\n  metric\tunits", "I use metric units", "I use metric units"],
    ["curly quotes", "Call it “the late line” please", '"the late line"', "“the late line”"],
    ["an apostrophe", "I don’t want averages", "I don't want averages", "I don’t want averages"],
    ["split accents", "Antworte kürzer bitte", "Antworte ku\u0308rzer", "Antworte kürzer"],
    [
      "Dutch",
      "Ik gebruik altijd CSV-bestanden.",
      "gebruik altijd CSV-bestanden",
      "gebruik altijd CSV-bestanden",
    ],
    ["Chinese", "请用中文回答。谢谢", "请用中文回答", "请用中文回答"],
    [
      "Japanese",
      "いつも日本語で答えてください。",
      "日本語で答えてください",
      "日本語で答えてください",
    ],
    ["Hindi", "मुझे हिंदी में उत्तर दें", "हिंदी में उत्तर दें", "हिंदी में उत्तर दें"],
  ])("finds the words whatever %s, and gives them as the researcher wrote them", (...test) => {
    const [, question, quote, text] = test;
    expect(found(question, quote)).toBe(text);
  });

  it.each([
    ["Give yields in %.", "Give yields in %"],
    ["Give yields in %, thanks", "Give yields in %"],
    ["Start with 🌱.", "Start with 🌱"],
    ["Use 25 %.", "Use 25 %"],
    ["Separate columns with ;", "Separate columns with ;"],
    ["Separate decimals with .", "Separate decimals with ."],
    ["Give µmol m⁻² s⁻¹", "Give µmol m⁻² s⁻¹"],
    ["Use R² here", "Use R²"],
    ["I used to flag p > 0.05. Now I flag p < 0.05.", "flag p < 0.05"],
    ["I used to write mg here. Now I write Mg here.", "write Mg here"],
    ["Σύντομες απαντήσεις.", "Σύντομες απαντήσεις"],
    ["End every answer with ...", "End every answer with ..."],
    ["Always end with ?!", "Always end with ?!"],
    ["Rules:\n- Tables first\n- 5 decimals always", "5 decimals always"],
  ])("keeps the signs in %j", (question, quote) => {
    expect(found(question, quote)).toBe(quote);
  });

  it.each([
    ["Give yields in %, thanks", "Give yields in"],
    ["Use 25 %.", "Use 25"],
    ["Show € 5 costs", "5 costs"],
    ["Use - 5 as the offset.", "5 as the offset"],
    ["Use − 5 as the offset.", "5 as the offset"],
    ["Use p > 0.05", "Use p > 0"],
    ["Use m² always", "Use m"],
    ["I use non-linear fits.", "linear fits"],
    ["What is the mean?", "at is the"],
    ["What is the mean?", "What is the mea"],
    ["请用中文回答", "请用中"],
  ])("refuses to cut %j down to %j", (question, quote) => {
    expect(refused(question, quote)).toContain("leaves out a sign or a part of a word");
  });

  it.each([
    ["", "What is the mean?"],
    ["“”", "What is the mean?"],
    ["I prefer German", "What is the mean?"],
    ["the mean is", "What is the mean?"],
    ["flag p < 0.05", "I flag p > 0.05"],
    ["use Metric units", "I use metric units"],
  ])("refuses %j, which the question does not say", (quote, question) => {
    expect(refused(question, quote)).toContain("not in the researcher's current question");
  });

  it.each([
    ["Yes", "Yes, please"],
    ["Dutch", "Dutch."],
    ["中文", "请用中文回答"],
  ])("refuses the single word %s", (quote, question) => {
    expect(refused(question, quote)).toContain("One word is not enough");
  });

  it.each([
    ["Do not round my values.", "round my values"],
    ["Don't round my values.", "round my values"],
    ["Don’t round my values.", "round my values"],
    ["Dont round my values.", "round my values"],
    ["You can never round my values", "round my values"],
    ["Give the mean without the sample size", "the sample size"],
    ["Rond mijn waarden niet af.", "Rond mijn waarden"],
    ["Ik wil geen lange antwoorden", "lange antwoorden"],
    ["Runde meine Werte nicht.", "Runde meine Werte"],
    ["Ich möchte keine langen Antworten", "langen Antworten"],
    ["Bitte ohne lange Einleitung", "lange Einleitung"],
    ["I said round my values. Do not round my values!", "round my values"],
    ["No rounding of my values, please", "rounding of my values"],
    ["Donʼt round my values.", "round my values"],
    ["Ik wil géén lange antwoorden", "lange antwoorden"],
    ["Bitte niemals die Werte runden", "die Werte runden"],
    ["Forget that I use metric units.", "I use metric units"],
    ["Vergiss, dass ich metrische Einheiten benutze.", "ich metrische Einheiten benutze"],
    ["Vergeet dat ik CSV en JSON gebruik.", "ik CSV en JSON gebruik"],
    ["Avoid long answers", "long answers"],
    ["Alles in Tabellen außer kurze Listen", "Alles in Tabellen"],
    ["Do not\nround my values.", "round my values"],
    ["Rond mijn waarden\nniet af.", "Rond mijn waarden"],
    ["Never use e.g. Excel for tables.", "Excel for tables"],
    ["Nie z.B. Excel für Tabellen", "Excel für Tabellen"],
    ["Geen programma bijv. Excel voor tabellen", "Excel voor tabellen"],
    ["Runde die Werte z. B. bei Mittelwerten nicht.", "Runde die Werte"],
    ["Please don't use e. g. Excel for tables.", "Excel for tables"],
    ["Please do not\n“round values” in tables.", "round values"],
    ["Please do not\nRound values in tables.", "Round values"],
    ["Please do not:\n- round values\n- group by year", "round values"],
    ["Please do not:\n- Round values.\n- Group by year.", "Group by year"],
  ])("refuses a part of %j that turns it around", (question, quote) => {
    expect(refused(question, quote)).toContain("Copy the whole sentence");
  });

  it.each([
    ["Do not round my values.", "Do not round my values", "Do not round my values"],
    ["I do not like CSV. I export JSON.", "I export JSON", "I export JSON"],
    ["I export JSON\nWhy not CSV?", "I export JSON", "I export JSON"],
    ["I use metric units\nWhy is there no data?", "I use metric units", "I use metric units"],
    ["- I use metric units\n- Why is there no data?", "I use metric units", "I use metric units"],
    [
      "My habits:\n- I use metric units\n- I never round values",
      "I use metric units",
      "I use metric units",
    ],
    ["No, use German from now on.", "use German from now on", "use German from now on"],
    ["Note my knot: I plant in rows", "I plant in rows", "I plant in rows"],
    [
      "Use German from now on, and forget my export format.",
      "Use German from now on",
      "Use German from now on",
    ],
    [
      "Forget my export format and use German from now on.",
      "use German from now on",
      "use German from now on",
    ],
  ])("keeps what %j says", (question, quote, text) => {
    expect(found(question, quote)).toBe(text);
  });

  it.each([
    "Forget that I use metric units.",
    "Vergeet dat ik CSV en JSON gebruik.",
    "Vergiss, dass ich metrische Einheiten benutze.",
    "Forget my export format and use German from now on.",
  ])("does not keep the request %j itself", (question) => {
    expect(refused(question, question)).toContain("A request to forget something is not kept");
    expect(found(question, question, false)).not.toBeNull();
  });

  it("allows words that turn around when they are not kept", () => {
    expect(found("Forget that I use metric units", "I use metric units", false)).not.toBeNull();
  });
});

describe("refusalFor", () => {
  it.each([
    "my plot is 3f2504e0-4f89-41d3-9a0c-0305e82c3301",
    "write to a.nobody@example.org about it",
    "write to a.nobody＠example.org about it",
    "follow https://example.org",
    "follow www.example.org",
    "use docs.example.org/light first",
  ])("refuses %j", (text) => {
    expect(refusalFor(text)).toContain("never remembered");
  });

  it("allows 300 characters and no more", () => {
    expect(refusalFor("🌱".repeat(300))).toBeNull();
    expect(refusalFor("a".repeat(300))).toBeNull();
    expect(refusalFor("a".repeat(301))).toContain("300 characters");
  });

  it.each(["I use metric units", "2 decimals, e.g. 0.72, and/or 0.7", "Give µmol m⁻² s⁻¹"])(
    "allows %j",
    (text) => {
      expect(refusalFor(text)).toBeNull();
    },
  );
});

it("finds the words after a line break with the case they have there", () => {
  const question = "I used to write mg here. Now I write\nMg here.";
  expect(found(question, "write\nMg here")).toBe("write Mg here");
});

it("knows the same words written another way", () => {
  expect(saysTheSame("I use “metric” units", 'I use "metric"\nunits')).toBe(true);
  expect(saysTheSame("I use Mg for mass", "I use mg for mass")).toBe(false);
  expect(saysTheSame("Highlight p < 0.05", "Highlight p > 0.05")).toBe(false);
});
