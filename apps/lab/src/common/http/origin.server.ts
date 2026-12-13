export function isCanonicalOrigin(
  origin: string,
  request: Request,
  environment: Record<string, string | undefined>,
) {
  return origin === new URL(environment.BETTER_AUTH_URL || request.url).origin;
}
