import { createFileRoute, redirect } from "@tanstack/react-router";

export function redirectToAdminUsers() {
  throw redirect({ to: "/admin/users", search: { offset: 0, search: "" } });
}

export const Route = createFileRoute("/_protected/admin/")({
  beforeLoad: redirectToAdminUsers,
});
