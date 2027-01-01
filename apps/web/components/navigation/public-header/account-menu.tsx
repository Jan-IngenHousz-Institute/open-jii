import { UserAvatar } from "@/components/user-avatar";
import { ChevronDown } from "lucide-react";
import Link from "next/link";

import { useTranslation } from "@repo/i18n";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@repo/ui/components/dropdown-menu";
import { cn } from "@repo/ui/lib/utils";

import type { Visitor } from "./use-visitor";

// A light fill of its own, because the avatar sits on the teal header as well as on the light menu.
const avatarClass = "bg-secondary text-primary h-8 w-8 text-xs";

export function AccountIdentity({ visitor, className }: { visitor: Visitor; className?: string }) {
  return (
    <div className={cn("flex items-center gap-3", className)}>
      <UserAvatar avatarUrl={visitor.avatarUrl} name={visitor.avatarName} className={avatarClass} />
      <div className="grid min-w-0 flex-1 leading-tight">
        <span className="truncate font-medium">{visitor.name}</span>
        <span className="truncate text-[0.875em] opacity-80">{visitor.email}</span>
      </div>
    </div>
  );
}

interface AccountMenuProps {
  visitor: Visitor;
  locale: string;
}

/** What a signed-in visitor can do from a wide header. The phone menu lists the same. */
export function AccountMenu({ visitor, locale }: AccountMenuProps) {
  const { t } = useTranslation();
  const { t: tNavigation } = useTranslation("publicNavigation");

  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        aria-label={tNavigation("header.accountMenu")}
        className="focus-visible:outline-(--header-mark) group flex min-h-11 cursor-pointer items-center gap-1.5 rounded-sm focus-visible:outline-[3px] focus-visible:outline-offset-[3px]"
      >
        <UserAvatar
          avatarUrl={visitor.avatarUrl}
          name={visitor.avatarName}
          className={avatarClass}
        />
        <ChevronDown
          aria-hidden="true"
          className="size-4 transition-transform group-data-[state=open]:rotate-180 motion-reduce:transition-none"
        />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="bg-popover w-64 text-base">
        <AccountIdentity visitor={visitor} className="px-2 py-1.5" />
        <DropdownMenuSeparator />
        <DropdownMenuItem asChild className="text-base">
          <Link href={`/${locale}/platform/account`}>{t("auth.account")}</Link>
        </DropdownMenuItem>
        <DropdownMenuItem
          className="text-base"
          disabled={visitor.isSigningOut}
          onSelect={visitor.signOut}
        >
          {t("auth.signOut")}
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
