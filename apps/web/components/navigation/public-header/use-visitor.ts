import { ownName, personName } from "@/components/people/person-name";
import { useRouter } from "next/navigation";
import { useSignOut } from "~/hooks/auth/useSignOut/useSignOut";
import { useGetUserProfile } from "~/hooks/profile/useGetUserProfile/useGetUserProfile";
import { navigateFromAuth } from "~/lib/auth-callback";

import { useSession } from "@repo/auth/client";
import { useTranslation } from "@repo/i18n";

export interface Visitor {
  name: string;
  /** Their own name, for the initials. */
  avatarName: string;
  avatarUrl?: string | null;
  email: string;
  signOut: () => void;
  isSigningOut: boolean;
}

/**
 * Who is signed in, or null. Read in the browser, so that a public page is the same for everyone and
 * can be cached: the server and the first render show the header of a guest.
 */
export function useVisitor(): Visitor | null {
  const { t } = useTranslation();
  const router = useRouter();
  const { data: session } = useSession();
  const { data: profile } = useGetUserProfile(session?.user.id ?? "");
  const signOut = useSignOut();
  if (!session?.user) return null;

  const person = profile ?? {};
  return {
    name: personName(person, t),
    avatarName: ownName(person) ?? "",
    avatarUrl: profile?.avatarUrl,
    email: session.user.email,
    signOut: () => signOut.mutate(undefined, { onSuccess: () => navigateFromAuth("/", router) }),
    isSigningOut: signOut.isPending,
  };
}
