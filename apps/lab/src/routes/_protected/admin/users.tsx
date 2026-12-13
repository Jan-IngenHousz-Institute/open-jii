import { useForm } from "@tanstack/react-form";
import { queryOptions, useQueryClient, useSuspenseQuery } from "@tanstack/react-query";
import { createFileRoute } from "@tanstack/react-router";
import { createColumnHelper, tableFeatures, useTable } from "@tanstack/react-table";
import { useState } from "react";
import { z } from "zod";

import { Button } from "@repo/ui/components/button";
import {
  Dialog,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@repo/ui/components/dialog";
import { Input } from "@repo/ui/components/input";
import { Label } from "@repo/ui/components/label";
import {
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
  Table as UiTable,
} from "@repo/ui/components/table";
import { Textarea } from "@repo/ui/components/textarea";

import { LabDialogContent } from "../../../components/dialog-focus.tsx";
import { Choice } from "../../../components/ui/choice.tsx";
import { reviewAccess } from "../../../modules/identity/presentation/access.functions.ts";
import { ensureAdmin } from "../../../modules/identity/presentation/auth.functions.ts";
import { listUsers, manageUser } from "../../../modules/identity/presentation/users.functions.ts";

const usersQuery = (offset: number, search: string) =>
  queryOptions({
    queryKey: ["users", offset, search],
    queryFn: () => listUsers({ data: { offset, search } }),
  });
const searchSchema = z.object({
  offset: z.coerce.number().int().nonnegative().catch(0),
  search: z.string().catch(""),
});
export const Route = createFileRoute("/_protected/admin/users")({
  beforeLoad: () => ensureAdmin(),
  validateSearch: searchSchema,
  loaderDeps: ({ search }) => search,
  loader: ({ context, deps }) =>
    context.queryClient.ensureQueryData(usersQuery(deps.offset, deps.search)),
  component: Users,
});
type ManagedUser = Awaited<ReturnType<typeof listUsers>>["users"][number];
const features = tableFeatures({});
const helper = createColumnHelper<typeof features, ManagedUser>();
const columns = helper.columns([
  helper.accessor("name", { header: "Name" }),
  helper.accessor("email", { header: "Email" }),
  helper.accessor("role", { header: "Role" }),
  helper.accessor("accessStatus", { header: "Register access" }),
  helper.accessor("banned", {
    header: "Account ban",
    cell: ({ getValue }) => (getValue() ? "Banned" : "Active"),
  }),
]);
function Users() {
  const search = Route.useSearch();
  const navigate = Route.useNavigate();
  const { data } = useSuspenseQuery(usersQuery(search.offset, search.search));
  const table = useTable({
    features,
    columns,
    data: data.users,
    getRowId: (row) => row.id,
  });
  const [selected, setSelected] = useState<ManagedUser | null>(null);
  return (
    <main>
      <p className="text-xs font-medium text-muted-foreground">ADMINISTRATION</p>
      <h1>Users</h1>
      <p>Review access requests and manage members of the shared register.</p>
      <Label htmlFor="user-email-search">
        Search email{" "}
        <Input
          id="user-email-search"
          value={search.search}
          onChange={(event) =>
            navigate({
              search: { offset: 0, search: event.target.value },
              replace: true,
            })
          }
        />
      </Label>
      <div className="rounded-md border">
        <UiTable scrollRegionLabel="User accounts">
          <TableHeader>
            {table.getHeaderGroups().map((group) => (
              <TableRow key={group.id}>
                {group.headers.map((header) => (
                  <TableHead key={header.id}>
                    <table.FlexRender header={header} />
                  </TableHead>
                ))}
                <TableHead>Manage</TableHead>
              </TableRow>
            ))}
          </TableHeader>
          <TableBody>
            {table.getRowModel().rows.map((row) => (
              <TableRow key={row.id}>
                {row.getAllCells().map((cell) => (
                  <TableCell key={cell.id}>
                    <table.FlexRender cell={cell} />
                  </TableCell>
                ))}
                <TableCell>
                  <Button type="button" variant="outline" onClick={() => setSelected(row.original)}>
                    Manage access
                  </Button>
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </UiTable>
      </div>
      <p className="text-sm text-muted-foreground">{data.total} users</p>
      <Button
        type="button"
        disabled={search.offset === 0}
        onClick={() =>
          navigate({
            search: { ...search, offset: Math.max(0, search.offset - 50) },
          })
        }
      >
        Previous
      </Button>{" "}
      <Button
        type="button"
        disabled={search.offset + 50 >= data.total}
        onClick={() => navigate({ search: { ...search, offset: search.offset + 50 } })}
      >
        Next
      </Button>
      {selected && <UserForm key={selected.id} user={selected} close={() => setSelected(null)} />}
    </main>
  );
}
function UserForm({ user, close }: { user: ManagedUser; close: () => void }) {
  const queryClient = useQueryClient();
  const [error, setError] = useState("");
  const form = useForm({
    defaultValues: {
      action: "setRole",
      role: user.role === "admin" ? "admin" : "user",
      banReason: "",
    },
    onSubmit: async ({ value }) => {
      try {
        if (value.action === "setRole")
          await manageUser({
            data: {
              action: "setRole",
              userId: user.id,
              role: value.role === "admin" ? "admin" : "user",
            },
          });
        if (value.action === "banUser")
          await manageUser({
            data: {
              action: "banUser",
              userId: user.id,
              banReason: value.banReason,
            },
          });
        if (value.action === "removeGithubSignIn")
          await manageUser({
            data: {
              action: "removeGithubSignIn",
              userId: user.id,
              reason: value.banReason,
            },
          });
        if (value.action === "unbanUser")
          await manageUser({ data: { action: "unbanUser", userId: user.id } });
        await queryClient.invalidateQueries({ queryKey: ["users"] });
        close();
      } catch (reason) {
        setError(reason instanceof Error ? reason.message : "Could not update access");
      }
    },
  });

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) close();
      }}
    >
      <LabDialogContent>
        <DialogHeader>
          <DialogTitle>Manage {user.name}</DialogTitle>
          <DialogDescription>
            Review register membership or change this account's role.
          </DialogDescription>
        </DialogHeader>
        <AccessDecision user={user} close={close} />
        <form
          className="space-y-4"
          onSubmit={(event) => {
            event.preventDefault();
            void form.handleSubmit();
          }}
        >
          <form.Field name="action">
            {(field) => (
              <div className="space-y-2">
                <Label htmlFor="access-action">Action</Label>
                <Choice
                  id="access-action"
                  label="Action"
                  value={field.state.value}
                  onChange={field.handleChange}
                  options={[
                    { value: "setRole", label: "Change role" },
                    { value: "banUser", label: "Ban user" },
                    { value: "unbanUser", label: "Unban user" },
                    {
                      value: "removeGithubSignIn",
                      label: "Remove connected GitHub sign-in",
                    },
                  ]}
                />
              </div>
            )}
          </form.Field>
          <form.Subscribe selector={(state) => state.values.action}>
            {(action) => (
              <>
                {action === "setRole" && (
                  <form.Field name="role">
                    {(field) => (
                      <div className="space-y-2">
                        <Label htmlFor="access-role">Role</Label>
                        <Choice
                          id="access-role"
                          label="Role"
                          value={field.state.value}
                          onChange={field.handleChange}
                          options={[
                            { value: "user", label: "User, custody workflows" },
                            { value: "admin", label: "Administrator" },
                          ]}
                        />
                      </div>
                    )}
                  </form.Field>
                )}
                {(action === "banUser" || action === "removeGithubSignIn") && (
                  <form.Field
                    name="banReason"
                    validators={{
                      onChange: ({ value }) => (!value.trim() ? "A reason is required" : undefined),
                      onSubmit: ({ value }) => (!value.trim() ? "A reason is required" : undefined),
                    }}
                  >
                    {(field) => (
                      <div className="space-y-2">
                        <Label htmlFor="ban-reason">
                          {action === "removeGithubSignIn"
                            ? "Reason for removing GitHub sign-in"
                            : "Ban reason"}
                        </Label>
                        {action === "removeGithubSignIn" && (
                          <p className="text-sm text-muted-foreground">
                            Only a previously connected account can use this action. All of this
                            member's Lab sessions will end; they must sign in with openJII. Another
                            administrator must act on your account.
                          </p>
                        )}
                        <Input
                          id="ban-reason"
                          value={field.state.value}
                          onChange={(event) => field.handleChange(event.target.value)}
                          onBlur={field.handleBlur}
                        />
                        {field.state.meta.errors.map((message) => (
                          <p key={String(message)} className="text-sm text-destructive">
                            {message}
                          </p>
                        ))}
                      </div>
                    )}
                  </form.Field>
                )}
              </>
            )}
          </form.Subscribe>
          {error && (
            <p role="alert" className="text-sm text-destructive">
              {error}
            </p>
          )}
          <DialogFooter>
            <Button type="button" variant="outline" onClick={close}>
              Cancel
            </Button>
            <form.Subscribe selector={(state) => state.isSubmitting}>
              {(pending) => (
                <Button type="submit" isLoading={pending}>
                  Save access
                </Button>
              )}
            </form.Subscribe>
          </DialogFooter>
        </form>
      </LabDialogContent>
    </Dialog>
  );
}

function AccessDecision({ user, close }: { user: ManagedUser; close: () => void }) {
  const queryClient = useQueryClient();
  const [error, setError] = useState("");
  const form = useForm({
    defaultValues: {
      decision: user.accessStatus === "approved" ? "revoke" : "approve",
      reason: "",
    },
    onSubmit: async ({ value }) => {
      try {
        await reviewAccess({
          data: {
            userId: user.id,
            decision:
              value.decision === "approve"
                ? "approve"
                : value.decision === "reject"
                  ? "reject"
                  : "revoke",
            reason: value.reason,
          },
        });
        await queryClient.invalidateQueries({ queryKey: ["users"] });
        close();
      } catch (reason) {
        setError(reason instanceof Error ? reason.message : "Could not update access");
      }
    },
  });
  return (
    <section className="space-y-3 border-b pb-4">
      <p>Register access: {user.accessStatus}</p>
      {user.request && (
        <dl className="space-y-2 text-sm">
          <dt className="font-medium">Request from</dt>
          <dd>
            {user.request.name}, {user.request.organisation}
          </dd>
          <dt className="font-medium">Reason for access</dt>
          <dd className="break-words whitespace-pre-wrap">{user.request.reason}</dd>
          {user.request.decisionReason && (
            <>
              <dt className="font-medium">Previous decision</dt>
              <dd>{user.request.decisionReason}</dd>
            </>
          )}
        </dl>
      )}
      <form
        className="space-y-3"
        onSubmit={(event) => {
          event.preventDefault();
          void form.handleSubmit();
        }}
      >
        <form.Field name="decision">
          {(field) => (
            <div className="space-y-2">
              <Label htmlFor="membership-decision">Membership decision</Label>
              <Choice
                id="membership-decision"
                label="Membership decision"
                value={field.state.value}
                onChange={field.handleChange}
                options={
                  user.accessStatus === "approved"
                    ? [{ value: "revoke", label: "Remove register access" }]
                    : [
                        { value: "approve", label: "Approve register access" },
                        ...(user.accessStatus === "pending" && user.request
                          ? [{ value: "reject", label: "Decline request" }]
                          : []),
                      ]
                }
              />
            </div>
          )}
        </form.Field>
        <form.Field name="reason">
          {(field) => (
            <div className="space-y-2">
              <Label htmlFor="decision-reason">Reason for decision</Label>
              <Textarea
                id="decision-reason"
                required
                maxLength={2000}
                value={field.state.value}
                onChange={(event) => field.handleChange(event.target.value)}
              />
            </div>
          )}
        </form.Field>
        <p className="text-sm text-muted-foreground">
          The decision and reason are recorded. This account will need to sign in again. Revoking
          Equipment access keeps organization-mode Seeds access while JII membership is live. Remove
          upstream openJII membership or ban this account to remove Seeds access.
        </p>
        {error && (
          <p role="alert" className="text-destructive">
            {error}
          </p>
        )}
        <form.Subscribe selector={(state) => state.isSubmitting}>
          {(pending) => (
            <Button type="submit" isLoading={pending}>
              Save membership
            </Button>
          )}
        </form.Subscribe>
      </form>
    </section>
  );
}
