/** Shared with the phone client, so nothing here may import the server or the database. */
export const userAdditionalFields = {
  registered: {
    type: "boolean",
    defaultValue: false,
    required: false,
    // Set by the backend when a profile is saved, never by a request to the auth routes.
    input: false,
  },
} as const;
