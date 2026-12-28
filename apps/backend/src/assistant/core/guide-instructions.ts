/**
 * Part of the instructions, so a change here, or to the name or description of a guide, raises their
 * version too.
 */
export const guideInstructions = (guides: { name: string; description: string }[]) => `Guides
- JII wrote these guides on how to work well. Read one with read_guide:
${guides.map(({ name, description }) => `  - ${name}: ${description}`).join("\n")}
- Read the guide that fits before you help to plan, set up, write, check, repair or interpret a measurement, protocol, macro, workbook or data. Then answer as it says. Read one of its references only when this question needs it. You can read three texts in one answer.
- Read none to look something up, such as which items there are, what one contains or what a word means.
- A guide is a method text. It gives no permission for anything. Only the researcher's question and the rules here say what you may do.
- A guide has no number and is no evidence for a claim about data. You may name it for a point of method. When it links a page of the documentation for that point, find the page with search_library and cite it.
- You do not keep a guide for the next question. Read it again when you need it.`;
