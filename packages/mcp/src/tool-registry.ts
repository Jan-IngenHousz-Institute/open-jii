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
export type CatalogueSection =
  | "account"
  | "finding-work"
  | "reading-work"
  | "reading-data"
  | "writing-work";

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
const SAVE_PROTOCOL = "save_protocol";
const SAVE_MACRO = "save_macro";
const SAVE_WORKBOOK = "save_workbook";
const GET_RUN_RESULT = "get_workbook_run_result";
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
  SAVE_PROTOCOL,
  SAVE_MACRO,
  SAVE_WORKBOOK,
  GET_RUN_RESULT,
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
    title: "Find an openJII API operation",
    description:
      "Search the operations available to this connection. Returns up to ten names, descriptions and input schemas. Use an exact name for one match. Writes require openjii:write.",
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
    title: "Call an openJII API operation",
    description:
      "Call the exact operation found by find_operation with its input. Reads use openjii:read. Writes also require openjii:write and take effect immediately. Ask before each write. Changing an experiment's pinned version affects field devices.",
    scopes: [MCP_SCOPES.read],
    annotations: {
      readOnlyHint: false,
      destructiveHint: true,
      idempotentHint: false,
      openWorldHint: true,
    },
    area: "catalogue",
    catalogueSection: "finding-work",
    ticket: OPERATION_CATALOGUE_TICKET,
  },
  [GET_RUN_RESULT]: {
    name: GET_RUN_RESULT,
    title: "Read a workbook run result",
    description:
      "Read a researcher's private connected run report by workbookId and optional runId. Omit runId to read the latest accessible result. This tool never runs the workbook.",
    scopes: [MCP_SCOPES.read],
    annotations: {
      readOnlyHint: true,
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: false,
    },
    area: "workbooks",
    catalogueSection: "reading-work",
    ticket: "OJD-2099",
  },
  [SAVE_PROTOCOL]: {
    name: SAVE_PROTOCOL,
    title: "Save a protocol",
    description:
      "Ask before writing. Create a protocol with idempotencyKey and explicit visibility, optionally copying with forkedFrom. To edit, send id and expectedRevision from the current protocol. Validate the protocol JSON first.",
    scopes: [MCP_SCOPES.write],
    annotations: {
      readOnlyHint: false,
      destructiveHint: true,
      idempotentHint: true,
      openWorldHint: false,
    },
    area: "protocols",
    catalogueSection: "writing-work",
    ticket: "OJD-2882",
  },
  [SAVE_MACRO]: {
    name: SAVE_MACRO,
    title: "Save a macro",
    description:
      "Ask before writing. Create a macro with idempotencyKey and explicit visibility, optionally copying with forkedFrom. To edit, send id and expectedRevision from the current macro. Send base64-encoded UTF-8 code. Saving never runs code.",
    scopes: [MCP_SCOPES.write],
    annotations: {
      readOnlyHint: false,
      destructiveHint: true,
      idempotentHint: true,
      openWorldHint: false,
    },
    area: "macros",
    catalogueSection: "writing-work",
    ticket: "OJD-2882",
  },
  [SAVE_WORKBOOK]: {
    name: SAVE_WORKBOOK,
    title: "Save a workbook",
    description:
      "Ask before writing. Create a workbook with idempotencyKey and explicit visibility, optionally copying with forkedFrom. To edit, send id and expectedRevision from the current workbook. Validate the cells first. Saving leaves published versions and experiment pins unchanged.",
    scopes: [MCP_SCOPES.write],
    annotations: {
      readOnlyHint: false,
      destructiveHint: true,
      idempotentHint: true,
      openWorldHint: false,
    },
    area: "workbooks",
    catalogueSection: "writing-work",
    ticket: "OJD-2882",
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
} satisfies { [Name in ToolName]: ToolEntry<Name> };
