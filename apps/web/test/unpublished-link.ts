/** How the Contentful client fails when a linked entry is not published: the rest is in the error. */
export const unpublishedLink = (data: unknown) =>
  Object.assign(new Error("GraphQL Error"), {
    response: {
      status: 200,
      data,
      errors: [{ extensions: { contentful: { code: "UNRESOLVABLE_LINK" } } }],
    },
  });
