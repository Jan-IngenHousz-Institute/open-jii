interface PartialAnswer {
  data?: unknown;
  errors?: { extensions?: { contentful?: { code?: string } } }[];
}

/**
 * With a link to an entry nobody published, Contentful answers with an error and with everything
 * else, that link being null. The client throws all of it away. This keeps what did come, so that
 * unpublishing one photo does not take a page down.
 */
export async function withoutUnpublishedLinks<T>(query: Promise<T>): Promise<T> {
  try {
    return await query;
  } catch (error) {
    const { data, errors } = (error as { response?: PartialAnswer }).response ?? {};
    const isOnlyLinks =
      errors?.length &&
      errors.every(({ extensions }) => extensions?.contentful?.code === "UNRESOLVABLE_LINK");
    if (!data || !isOnlyLinks) throw error;
    return data as T;
  }
}
