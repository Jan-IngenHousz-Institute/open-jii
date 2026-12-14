export function isSingleBearerAuthorization(values?: readonly string[]): boolean {
  return values?.length === 1 && /^Bearer [A-Za-z0-9._~+/-]+=*$/i.test(values[0]);
}
