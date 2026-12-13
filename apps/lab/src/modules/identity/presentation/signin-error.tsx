import { Link } from "@tanstack/react-router";

import { OPENJII_EMAIL_CONFLICT_MESSAGE } from "../core/rules/signin-messages.ts";

export function SigninError({ message }: { message: string }) {
  return (
    <>
      {message}
      {message === OPENJII_EMAIL_CONFLICT_MESSAGE && (
        <>
          {" "}
          <Link to="/account" className="underline">
            Open Account after signing in
          </Link>
        </>
      )}
    </>
  );
}
