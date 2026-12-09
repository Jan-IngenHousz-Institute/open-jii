/** What the auth client hands back when a change-email route refuses. */
export interface ChangeEmailError {
  code?: string;
  status: number;
}

/** The `account` string a refusal shows under the field, the same for every address. */
export function changeEmailErrorKey(error: ChangeEmailError) {
  switch (error.code) {
    case "INVALID_OTP":
      return "changeEmail.errorWrongCode";
    case "OTP_EXPIRED":
      return "changeEmail.errorExpired";
    case "TOO_MANY_ATTEMPTS":
      return "changeEmail.errorTooManyCodes";
  }
  return error.status === 429 ? "changeEmail.errorTooManyRequests" : "changeEmail.errorGeneric";
}
