// Quoting alone does not stop spreadsheets evaluating formulas hidden by whitespace.
function spreadsheetCell(value: string) {
  return /^(?:[ \t\r\n\uFEFF]*[=+\-@＝＋－＠]|[\t\r\n])/u.test(value) ? `'${value}` : value;
}

export const spreadsheetCsv = {
  header: true,
  escape_formulas: true,
  cast: { string: spreadsheetCell },
};
