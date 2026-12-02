// Plotly's symbol_defs.js flags stroke-only symbols with noFill.
export const MARKER_SYMBOLS = [
  { value: "circle", label: "circle" },
  { value: "square", label: "square" },
  { value: "diamond", label: "diamond" },
  { value: "triangle-up", label: "triangleUp" },
  { value: "triangle-down", label: "triangleDown" },
  { value: "star", label: "star" },
  { value: "hexagon", label: "hexagon" },
  { value: "cross", label: "cross" },
  { value: "x", label: "x" },
  { value: "asterisk", label: "asterisk", noFill: true },
];

export const GROUP_MARKER_SYMBOLS = MARKER_SYMBOLS.filter((symbol) => !symbol.noFill);
