import { ChevronsUpDown, LogOut } from "lucide-react";
import { useState, useSyncExternalStore } from "react";

import { Avatar, AvatarFallback, AvatarImage } from "@repo/ui/components/avatar";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@repo/ui/components/dropdown-menu";
import {
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
  useSidebar,
} from "@repo/ui/components/sidebar";
import { useTheme } from "@repo/ui/components/theme";

import { authClient } from "../../modules/identity/presentation/auth-client.ts";

const subscribeToNothing = () => () => undefined;

export function ThemeMenuItems() {
  const { theme, setTheme } = useTheme();
  const mounted = useSyncExternalStore(
    subscribeToNothing,
    () => true,
    () => false,
  );
  return (
    <>
      <DropdownMenuLabel>Appearance</DropdownMenuLabel>
      <DropdownMenuRadioGroup value={mounted ? theme : undefined} onValueChange={setTheme}>
        <DropdownMenuRadioItem value="light">Light</DropdownMenuRadioItem>
        <DropdownMenuRadioItem value="dark">Dark</DropdownMenuRadioItem>
        <DropdownMenuRadioItem value="system">System</DropdownMenuRadioItem>
      </DropdownMenuRadioGroup>
    </>
  );
}

export interface ShellUser {
  name: string;
  email: string;
  image?: string | null;
  role?: string | null;
}

export function NavUser({ user }: { user: ShellUser }) {
  const { isMobile } = useSidebar();
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  return (
    <SidebarMenu>
      <SidebarMenuItem>
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <SidebarMenuButton
              size="lg"
              className="data-[state=open]:bg-sidebar-accent data-[state=open]:text-sidebar-accent-foreground"
            >
              <Avatar aria-hidden="true" className="h-8 w-8 rounded-lg">
                <AvatarImage src={user.image ?? ""} alt="" />
                <AvatarFallback className="rounded-lg">JII</AvatarFallback>
              </Avatar>
              <div className="grid min-w-0 flex-1 text-left text-sm leading-tight">
                <span className="truncate font-medium" title={user.name}>
                  {user.name}
                </span>
                <span className="truncate text-xs" title={user.email}>
                  {user.email}
                </span>
              </div>
              <span className="sr-only">User menu</span>
              <ChevronsUpDown className="ml-auto size-4" />
            </SidebarMenuButton>
          </DropdownMenuTrigger>
          <DropdownMenuContent
            className="w-(--radix-dropdown-menu-trigger-width) min-w-56 rounded-lg"
            side={isMobile ? "bottom" : "right"}
            align="end"
            sideOffset={4}
          >
            <DropdownMenuLabel className="grid min-w-0 font-normal">
              <span className="truncate font-medium">{user.name}</span>
              <span className="truncate text-xs text-muted-foreground">{user.email}</span>
            </DropdownMenuLabel>
            <DropdownMenuSeparator />
            <ThemeMenuItems />
            <DropdownMenuSeparator />
            <DropdownMenuItem
              disabled={pending}
              onSelect={async (event) => {
                event.preventDefault();
                setPending(true);
                setError("");
                try {
                  const result = await authClient.signOut();
                  if (result.error) throw new Error("Sign out failed");
                  window.location.assign("/login");
                } catch {
                  setError("Could not sign out. Try again.");
                  setPending(false);
                }
              }}
            >
              <LogOut />
              {pending ? "Signing out…" : "Sign out"}
            </DropdownMenuItem>
            {error && (
              <p role="alert" className="max-w-56 px-2 py-1 text-sm text-destructive">
                {error}
              </p>
            )}
          </DropdownMenuContent>
        </DropdownMenu>
      </SidebarMenuItem>
    </SidebarMenu>
  );
}
