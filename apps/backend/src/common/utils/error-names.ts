const CLASS_NAME = /^[A-Z][A-Za-z0-9]{0,63}$/;
const ERROR_CODE = /^[A-Z][A-Z0-9_]{0,63}$/;

/** A name shaped like a class name. */
export const isClassName = (name: unknown): name is string =>
  typeof name === "string" && CLASS_NAME.test(name);

/** The error's class, when its name reads as one. */
export function classNameOf(error: Error): string | undefined {
  const name = error.constructor.name;
  return isClassName(name) ? name : undefined;
}

/** AppError and dependency codes are open strings. This shape still accepts matching input. */
export const isErrorCode = (code: unknown): code is string =>
  typeof code === "string" && ERROR_CODE.test(code);

/** A failure code such as `REPOSITORY_ERROR`, when the error carries one. */
export function errorCodeOf(error: unknown): string | undefined {
  const code: unknown =
    typeof error === "object" && error !== null && "code" in error ? error.code : undefined;
  return isErrorCode(code) ? code : undefined;
}
