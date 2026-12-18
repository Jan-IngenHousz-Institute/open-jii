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
const FETCH = "fetch";
const FIND_OPERATION = "find_operation";
const CALL_OPERATION = "call_operation";
const LIST_EXPERIMENT_TABLES = "list_experiment_tables";
const READ_EXPERIMENT_ROWS = "read_experiment_rows";

const OPERATION_CATALOGUE_TICKET = "OJD-2882";

export const TOOL_NAMES = [
  WHO_AM_I,
  SEARCH,
  LIST_EXPERIMENTS,
  FETCH,
  FIND_OPERATION,
  CALL_OPERATION,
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
      "or find an id for fetch.",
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
  [FETCH]: {
    name: FETCH,
    title: "Read an experiment, protocol, macro or workbook",
    description:
      "Reads one experiment, protocol, macro or workbook you can open, by the id that search or " +
      "list_experiments returned, and returns its link, its openjii:// address and its content as " +
      "JSON: the fields shown on its page, a protocol's code, a macro's source or a workbook's " +
      "cells. Pass the type search returned with the id when you have it. Content longer than " +
      "50,000 characters comes in parts: while nextOffset is not null, call fetch again with the " +
      "same id, offset set to nextOffset and revision set to the revision the first part " +
      "returned. If the item changes between parts, fetch refuses, and you read it again from " +
      "offset 0.",
    scopes: [MCP_SCOPES.read],
    annotations: {
      readOnlyHint: true,
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: false,
    },
    area: "search",
    catalogueSection: "reading-work",
    ticket: "OJD-2818",
  },
  [FIND_OPERATION]: {
    name: FIND_OPERATION,
    title: "Find an openJII API read",
    description:
      "Searches the openJII API reads you can run with call_operation and returns up to ten " +
      "matches with names, descriptions and input and output schemas. Pass words for what you need, " +
      'such as "macros compatible with a protocol", or a read\'s exact name to get that read ' +
      "alone. Use it for what the other tools do not cover, such as listing protocols, macros or " +
      "workbooks, or reading a workbook's published versions.",
    scopes: [MCP_SCOPES.read],
    annotations: {
      readOnlyHint: true,
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: false,
    },
    area: "catalogue",
    catalogueSection: "finding-work",
    ticket: OPERATION_CATALOGUE_TICKET,
  },
  [CALL_OPERATION]: {
    name: CALL_OPERATION,
    title: "Run an openJII API read",
    description:
      "Runs one openJII API read as you, by the exact name find_operation returned and with " +
      "input that fits the input schema it returned, and returns the read's answer as result. " +
      "The same access rules apply as in the web app. Data queries return only listed tables and columns. A read that takes too long " +
      "or answers with too much is stopped. Narrow the request, for example with " +
      "a search term or a page, and try again.",
    scopes: [MCP_SCOPES.read],
    annotations: {
      readOnlyHint: true,
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: false,
    },
    area: "catalogue",
    catalogueSection: "reading-work",
    ticket: OPERATION_CATALOGUE_TICKET,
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
      "Use columns or filters to narrow the read. Totals may be stale. A full final page leads to an empty page. " +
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
} satisfies { [Name in ToolName]: ToolEntry<Name> };
