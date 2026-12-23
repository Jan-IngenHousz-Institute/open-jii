"use client";

import { Fingerprint, Loader2 } from "lucide-react";
import { useRouter } from "next/navigation";
import { useSignInPasskey } from "~/hooks/auth/useSignInPasskey/useSignInPasskey";
import { getAuthCallback, getExpiredOAuthReturn, navigateFromAuth } from "~/lib/auth-callback";
import { getOAuthErrorReturn } from "~/lib/oauth-redirect";

import { didFollowAppRedirect } from "@repo/auth/client";
import { useTranslation } from "@repo/i18n";
import { Button } from "@repo/ui/components/button";
import { toast } from "@repo/ui/hooks/use-toast";

import { LastUsedBadge } from "./last-used-badge";

interface PasskeyLoginButtonProps {
  callbackUrl: string | undefined;
  locale: string;
  isLastUsed?: boolean;
}

export function PasskeyLoginButton({ callbackUrl, locale, isLastUsed }: PasskeyLoginButtonProps) {
  const { t } = useTranslation();
  const router = useRouter();
  const signInPasskey = useSignInPasskey();

  const handleClick = async () => {
    try {
      const { data, isRefreshed } = await signInPasskey.mutateAsync(undefined);
      if (!didFollowAppRedirect(data)) {
        navigateFromAuth(getExpiredOAuthReturn(locale) ?? getAuthCallback(callbackUrl), router, {
          isFullLoad: !isRefreshed,
        });
      }
    } catch (error) {
      const destination = getOAuthErrorReturn(locale, error);
      if (destination) {
        navigateFromAuth(destination, router);
        return;
      }
      // Covers WebAuthn ceremony cancellation too.
      toast({ description: t("auth.passkeyError"), variant: "destructive" });
    }
  };

  return (
    <div className="relative mb-6">
      <Button
        type="button"
        variant="outline"
        className="flex w-full items-center justify-center"
        disabled={signInPasskey.isPending}
        onClick={handleClick}
      >
        {signInPasskey.isPending ? (
          <Loader2 className="mr-2 h-4 w-4 animate-spin" />
        ) : (
          <Fingerprint className="mr-2 h-5 w-5" />
        )}
        <span>{t("auth.loginWith-passkey")}</span>
      </Button>
      {isLastUsed && <LastUsedBadge />}
    </div>
  );
}
