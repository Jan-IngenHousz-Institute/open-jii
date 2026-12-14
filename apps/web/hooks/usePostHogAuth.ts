"use client";

import { useEffect } from "react";

import { useSession } from "@repo/auth/client";

import { usePostHog } from "../providers/posthog-context";
import { useMyOrganizations } from "./organization/useMyOrganizations/useMyOrganizations";

export function usePostHogAuth() {
  const client = usePostHog();
  const { data: session, isPending } = useSession();
  const { data: organizations, isPending: isOrganizationsPending } = useMyOrganizations();
  const id = session?.user.id;
  const email = session?.user.email;

  useEffect(() => {
    if (!isPending) client?.setUser(id ? { id, email } : null);
  }, [client, id, email, isPending]);

  // Membership targeting works before consent. The client withholds email until acceptance.
  useEffect(() => {
    if (!id || !email || isPending || isOrganizationsPending) return;
    client?.setFlagProperties({
      email,
      organizationIds: organizations?.map((org) => org.id) ?? [],
    });
  }, [client, id, email, isPending, organizations, isOrganizationsPending]);
}

export function PostHogIdentifier() {
  usePostHogAuth();
  return null;
}
