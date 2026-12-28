import { DepartureLink } from "@/components/navigation/list-departure/departure-link";
import { CHANGE_OUTCOMES } from "@/hooks/assistant/change-outcome";
import { refusalOf } from "@/hooks/assistant/refusal";
import { useAssistantChange } from "@/hooks/assistant/useAssistantChange/useAssistantChange";
import { useDecideChange } from "@/hooks/assistant/useDecideChange/useDecideChange";
import { useUndoChange } from "@/hooks/assistant/useUndoChange/useUndoChange";
import { useLocale } from "@/hooks/useLocale";
import { formatDateTime } from "@/util/date";
import { Check, Clock, TriangleAlert, Undo2, X } from "lucide-react";
import * as React from "react";

import type {
  AssistantChange,
  AssistantChangePart,
  AssistantChangeState,
  AssistantUndo,
} from "@repo/api/domains/assistant/assistant.schema";
import { zVisibility } from "@repo/api/domains/visibility/visibility.schema";
import { useTranslation } from "@repo/i18n";
import { Badge } from "@repo/ui/components/badge";
import { Button } from "@repo/ui/components/button";
import { Spinner } from "@repo/ui/components/spinner";
import { cn } from "@repo/ui/lib/utils";

import { useAssistant } from "../assistant-context";
import { AssistantNotice } from "../assistant-notice";
import { ChangeFields } from "./change-fields";

const SAVED = { icon: Check, className: "bg-status-active text-status-active-foreground" };
const OPEN = { icon: Clock, className: "bg-status-stale text-status-stale-foreground" };
const CLOSED = { icon: X, className: "bg-muted text-foreground" };
const LOOKS: Record<AssistantChangeState, { icon: React.ElementType; className: string }> = {
  waiting: OPEN,
  running: { ...CLOSED, icon: Spinner },
  done: SAVED,
  partial: { ...OPEN, icon: TriangleAlert },
  unknown: { ...OPEN, icon: TriangleAlert },
  rejected: CLOSED,
  expired: { ...CLOSED, icon: Clock },
  failed: CLOSED,
  undone: { ...CLOSED, icon: Undo2 },
};

const ROWS = "grid grid-cols-[6.5rem_minmax(0,1fr)] gap-x-2.5 gap-y-1.5";

/** A change the assistant made, or one that waits for the researcher's yes. */
export function ChangePart({ part }: { part: AssistantChangePart }) {
  const assistant = useAssistant();
  if (!assistant?.threadId) return null;
  const { threadId, userId } = assistant;
  return <LoadedChange threadId={threadId} changeId={part.changeId} userId={userId} />;
}

interface LoadedChangeProps {
  threadId: string;
  changeId: string;
  userId: string;
}

function LoadedChange({ threadId, changeId, userId }: LoadedChangeProps) {
  const { t } = useTranslation("assistant");
  const change = useAssistantChange(threadId, changeId, userId);
  if (change.data) return <ChangeCard change={change.data} threadId={threadId} userId={userId} />;
  if (change.isPending) {
    return (
      <p className="text-muted-foreground flex items-center gap-2 text-sm">
        <Spinner className="size-3.5 motion-reduce:animate-none" aria-hidden />
        {t("change.loading")}
      </p>
    );
  }
  return (
    <AssistantNotice
      title={t("change.notLoaded")}
      action={
        <Button variant="outline" size="sm" onClick={() => void change.refetch()}>
          {t("failed.retry")}
        </Button>
      }
    />
  );
}

/** What the change does, in words that also name its button. */
function useAct({ kind, description, fields, names }: AssistantChange): string {
  const { t } = useTranslation("assistant");
  const valueOf = (name: string) => fields.find((field) => field.name === name)?.after;
  const visibility = zVisibility.safeParse(kind === "visibility" && valueOf("visibility")).data;
  if (visibility) return t(`change.acts.${visibility}`);
  const granteeId = kind === "share" && valueOf("granteeId");
  const grantee = typeof granteeId === "string" && names[granteeId];
  if (grantee) return t("change.acts.share", { grantee });
  return description;
}

/** Why a saved change cannot be undone. Nobody expects that of a new item, so its card is silent. */
function whyItStays({ undo }: AssistantChange, refusal: AssistantUndo["refusal"] = null) {
  if (refusal) return refusal;
  if (undo === "available" || undo === "new_item") return null;
  return undo === "never" ? "cannot_undo" : undo;
}

interface ChangeCardProps {
  change: AssistantChange;
  threadId: string;
  userId: string;
}

function ChangeCard({ change, threadId, userId }: ChangeCardProps) {
  const { t } = useTranslation("assistant");
  const locale = useLocale();
  const card = React.useRef<HTMLElement>(null);
  const titleId = React.useId();
  const act = useAct(change);
  const decide = useDecideChange(threadId, change, userId);
  const undo = useUndoChange(threadId, change.id, userId);
  const isSending = decide.isSending || undo.isSending;

  const { state, kind, problem, item, fields, expiresAt, publicAt, stopped } = change;
  const { icon: Icon, className } = LOOKS[state];
  const isWaiting = state === "waiting";
  const hasValues = fields.length > 0 || publicAt !== null;
  // Its values would read as what the item says now.
  const isNeverMade = CHANGE_OUTCOMES[state] === "nothing";
  const isStopped = isWaiting && stopped !== null;
  const isFinal = kind === "delete" || kind === "visibility";
  const about = t(`change.about.${state}`, "");
  // A newer server can give a reason that has no words here.
  const reason = isStopped
    ? (stopped.sentence ?? t(`change.stops.${stopped.reason}`, t("change.stops.unchecked")))
    : problem
      ? t(`change.problems.${problem}`, about)
      : about;

  const isUndoable = state === "done" && change.undo === "available";
  // Undoing a later change can have made room for this undo since.
  const refusal = undo.data?.change.undo === change.undo ? undo.data.refusal : null;
  const stays = state === "done" ? whyItStays(change, refusal) : null;

  // The buttons go away with the answer.
  const holdFocus = () => card.current?.focus();
  const answer = (isYes: boolean) => {
    holdFocus();
    decide.mutate(isYes);
  };

  const yes = (
    <Button
      key="yes"
      variant={isStopped ? "outline" : "default"}
      size="sm"
      disabled={isSending}
      onClick={() => answer(true)}
    >
      {act}
    </Button>
  );
  const no = (
    <Button
      key="no"
      variant={isStopped ? "default" : "outline"}
      size="sm"
      disabled={isSending}
      onClick={() => answer(false)}
    >
      {t("change.reject")}
    </Button>
  );

  return (
    <section
      ref={card}
      tabIndex={-1}
      aria-labelledby={titleId}
      className="bg-background flex flex-col rounded-lg border text-sm outline-none"
    >
      <header className="flex flex-col items-start gap-1.5 p-3">
        <div role="status">
          <Badge className={cn("motion-reduce:[&_svg]:animate-none", className)}>
            <Icon aria-hidden />
            {t(`change.states.${isStopped ? "stopped" : state}`, state)}
          </Badge>
        </div>
        <h4 id={titleId} className="wrap-anywhere font-semibold">
          {act}
        </h4>
        {reason && <p className="text-pretty">{reason}</p>}
        {isWaiting && isFinal && <p>{t("change.noUndo")}</p>}
      </header>
      {(item !== null || hasValues) && (
        <div className="flex flex-col gap-1.5 border-t p-3 text-[13px]">
          {item && (
            <dl className={ROWS}>
              <dt className="text-muted-foreground">{t(`kinds.${item.type}`)}</dt>
              <dd className="wrap-anywhere">
                <DepartureLink
                  href={`/${locale}${item.path}`}
                  prefetch={false}
                  className="font-medium underline underline-offset-2"
                >
                  {item.title || t(`kinds.${item.type}`)}
                </DepartureLink>
              </dd>
              {item.experiment && (
                <>
                  <dt className="text-muted-foreground">{t("kinds.experiment")}</dt>
                  <dd className="wrap-anywhere">{item.experiment}</dd>
                </>
              )}
            </dl>
          )}
          {isNeverMade && fields.length > 0 && (
            <h5 className="pt-1 font-medium">{t("change.proposed")}</h5>
          )}
          {hasValues && (
            <dl className={ROWS}>
              <ChangeFields change={change} />
              {publicAt && (
                <>
                  <dt className="text-muted-foreground">{t("change.opens")}</dt>
                  <dd>{t("change.opensAt", { time: formatDateTime(publicAt, locale) })}</dd>
                </>
              )}
            </dl>
          )}
        </div>
      )}
      {isWaiting && (
        <footer className="flex flex-col gap-2 border-t p-3">
          <div className="flex flex-wrap items-center gap-2">
            {isStopped ? [no, yes] : [yes, no]}
          </div>
          {decide.isError && (
            <p role="alert" className="text-destructive">
              {t(refusalOf(decide.error) === "noAccess" ? "change.notAllowed" : "change.notSent")}
            </p>
          )}
          {expiresAt && (
            <p className="text-muted-foreground text-xs">
              {t("change.openUntil", { time: formatDateTime(expiresAt, locale) })}
            </p>
          )}
        </footer>
      )}
      {(isUndoable || stays) && (
        <footer className="flex flex-col items-start gap-2 border-t p-3">
          {isUndoable && (
            <Button
              variant="outline"
              size="sm"
              disabled={isSending}
              aria-describedby={titleId}
              onClick={() => {
                holdFocus();
                undo.mutate();
              }}
            >
              <Undo2 aria-hidden />
              {t("change.undo")}
            </Button>
          )}
          {stays && (
            <p role={refusal ? "alert" : undefined} className="text-muted-foreground text-pretty">
              {isFinal
                ? t("change.noUndo")
                : t(`change.stays.${stays}`, t("change.stays.cannot_undo"))}
            </p>
          )}
          {undo.isError && (
            <p role="alert" className="text-destructive">
              {t(refusalOf(undo.error) === "noAccess" ? "change.notAllowed" : "change.notUndone")}
            </p>
          )}
        </footer>
      )}
    </section>
  );
}
