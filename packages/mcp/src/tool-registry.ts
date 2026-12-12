export const MCP_SCOPES = {
  read: "openjii:read",
  write: "openjii:write",
} as const;

export type ToolScope = (typeof MCP_SCOPES)[keyof typeof MCP_SCOPES];
export type ToolArea =
  | "account"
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

const LIST_EXPERIMENT_TABLES = "list_experiment_tables";
const READ_EXPERIMENT_ROWS = "read_experiment_rows";
const WHO_AM_I = "who_am_i";
const SEARCH = "search";
const LIST_EXPERIMENTS = "list_experiments";
const GET_EXPERIMENT = "get_experiment";

export const TOOL_NAMES = [
  WHO_AM_I,
  SEARCH,
  LIST_EXPERIMENTS,
  GET_EXPERIMENT,
  LIST_EXPERIMENT_TABLES,
  READ_EXPERIMENT_ROWS,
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
  [LIST_EXPERIMENT_TABLES]: {
    name: LIST_EXPERIMENT_TABLES,
    title: "List experiment tables",
    description:
      "Lists the tables on an experiment's Data tab, with their identifiers, display names, columns and row counts. Use an identifier as tableName in read_experiment_rows.",
    scopes: [MCP_SCOPES.read],
    annotations: {
      readOnlyHint: true,
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: false,
    },
    area: "data",
    catalogueSection: "reading-data",
    ticket: "OJD-2819",
  },
  [READ_EXPERIMENT_ROWS]: {
    name: READ_EXPERIMENT_ROWS,
    title: "Read experiment rows",
    description:
      "Reads up to 100 rows from a table listed by list_experiment_tables, newest first. " +
      "Use columns or filters to narrow the read. The result gives totalRows and nextPage. " +
      "While nextPage is not null, repeat the same request with page set to nextPage.",
    scopes: [MCP_SCOPES.read],
    annotations: {
      readOnlyHint: true,
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: false,
    },
    area: "data",
    catalogueSection: "reading-data",
    ticket: "OJD-2819",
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
} satisfies { [Name in ToolName]: ToolEntry<Name> };
