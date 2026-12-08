export const MCP_SCOPES = {
  read: "openjii:read",
  write: "openjii:write",
} as const;

export type ToolScope = (typeof MCP_SCOPES)[keyof typeof MCP_SCOPES];
export type ToolArea =
  | "account"
  | "catalogue"
  | "search"
  | "experiments"
  | "protocols"
  | "macros"
  | "workbooks"
  | "data";
export type CatalogueSection = "account" | "finding-work" | "reading-work" | "reading-data";

export interface ToolEntry<Name extends string = string> {
  name: Name;
  title: string;
  description: string;
  scopes: [ToolScope];
  annotations: {
    readOnlyHint: boolean;
    destructiveHint: boolean;
    idempotentHint: boolean;
    openWorldHint: boolean;
  };
  area: ToolArea;
  catalogueSection: CatalogueSection;
  ticket: `OJD-${number}`;
}

const WHO_AM_I = "who_am_i";
const SEARCH = "search";
const LIST_EXPERIMENTS = "list_experiments";
const GET_EXPERIMENT = "get_experiment";
const FIND_OPERATION = "find_operation";
const CALL_OPERATION = "call_operation";

export const TOOL_NAMES = [
  WHO_AM_I,
  SEARCH,
  LIST_EXPERIMENTS,
  GET_EXPERIMENT,
  FIND_OPERATION,
  CALL_OPERATION,
] as const;
export type ToolName = (typeof TOOL_NAMES)[number];

export const TOOL_REGISTRY = {
  [WHO_AM_I]: {
    name: WHO_AM_I,
    title: "Check the connected openJII account",
    description:
      "Returns your openJII account's id, name and email, and the id, name and your role for " +
      "each organization you belong to. Use this to verify the connection or check which account is active.",
    scopes: [MCP_SCOPES.read],
    annotations: {
      readOnlyHint: true,
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: false,
    },
    area: "account",
    catalogueSection: "account",
    ticket: "OJD-2814",
  },
  [SEARCH]: {
    name: SEARCH,
    title: "Search openJII",
    description:
      "Runs openJII search for your account and returns ranked matches with their type, id, title, " +
      "subtitle (a short summary line or, for a device, its serial number), type-specific details " +
      "and parent experiment when available, and a link. Use it when you know words from the work " +
      "but do not know its id.",
    scopes: [MCP_SCOPES.read],
    annotations: {
      readOnlyHint: true,
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: false,
    },
    area: "search",
    catalogueSection: "finding-work",
    ticket: "OJD-2815",
  },
  [LIST_EXPERIMENTS]: {
    name: LIST_EXPERIMENTS,
    title: "List experiments",
    description:
      "Lists experiments you can open, one page at a time, with their ids, names, status, " +
      "visibility and links. Archived experiments are excluded. Use it to browse experiments " +
      "or find an id for get_experiment.",
    scopes: [MCP_SCOPES.read],
    annotations: {
      readOnlyHint: true,
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: false,
    },
    area: "experiments",
    catalogueSection: "finding-work",
    ticket: "OJD-2815",
  },
  [GET_EXPERIMENT]: {
    name: GET_EXPERIMENT,
    title: "Read an experiment",
    description:
      "Reads an experiment by id, including an archived one you can open, and returns its name, " +
      "description, status, visibility, owning organization and link. Use it when you already " +
      "know the experiment id.",
    scopes: [MCP_SCOPES.read],
    annotations: {
      readOnlyHint: true,
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: false,
    },
    area: "experiments",
    catalogueSection: "reading-work",
    ticket: "OJD-2815",
  },
  [FIND_OPERATION]: {
    name: FIND_OPERATION,
    title: "Find an openJII API operation",
    description:
      "Search the available read operations by name or description and get their input schemas.",
    scopes: [MCP_SCOPES.read],
    annotations: {
      readOnlyHint: true,
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: false,
    },
    area: "catalogue",
    catalogueSection: "finding-work",
    ticket: "OJD-2857",
  },
  [CALL_OPERATION]: {
    name: CALL_OPERATION,
    title: "Call an openJII API operation",
    description: "Run a named read operation. Use find_operation to look up its input schema.",
    scopes: [MCP_SCOPES.read],
    annotations: {
      readOnlyHint: true,
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: false,
    },
    area: "catalogue",
    catalogueSection: "reading-work",
    ticket: "OJD-2857",
  },
} satisfies { [Name in ToolName]: ToolEntry<Name> };
