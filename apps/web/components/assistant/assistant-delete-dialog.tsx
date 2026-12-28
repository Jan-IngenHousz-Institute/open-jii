import { useTranslation } from "@repo/i18n";
import {
  AlertDialog,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@repo/ui/components/alert-dialog";
import { Button } from "@repo/ui/components/button";

interface AssistantDeleteDialogProps {
  isOpen: boolean;
  title: string;
  body: string;
  /** Says that the last try failed. */
  error: string | false;
  isPending: boolean;
  onDelete: () => void;
  onClose: () => void;
  onCloseAutoFocus: (event: Event) => void;
}

export function AssistantDeleteDialog({
  isOpen,
  title,
  body,
  error,
  isPending,
  onDelete,
  onClose,
  onCloseAutoFocus,
}: AssistantDeleteDialogProps) {
  const { t } = useTranslation("assistant");
  return (
    <AlertDialog open={isOpen} onOpenChange={(next) => !next && onClose()}>
      <AlertDialogContent
        className="ph-no-capture wrap-anywhere"
        onCloseAutoFocus={onCloseAutoFocus}
      >
        <AlertDialogHeader>
          <AlertDialogTitle>{title}</AlertDialogTitle>
          <AlertDialogDescription>{body}</AlertDialogDescription>
        </AlertDialogHeader>
        {error && (
          <p role="alert" className="text-destructive text-sm">
            {error}
          </p>
        )}
        <AlertDialogFooter>
          <AlertDialogCancel disabled={isPending}>{t("chats.cancel")}</AlertDialogCancel>
          <Button variant="destructive" isLoading={isPending} onClick={onDelete}>
            {t("chats.delete")}
          </Button>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
