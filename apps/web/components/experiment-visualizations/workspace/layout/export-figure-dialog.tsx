"use client";

import { useId, useRef, useState } from "react";

import { useTranslation } from "@repo/i18n";
import { Button } from "@repo/ui/components/button";
import type {
  ChartFigureSource,
  FigureExportOptions,
  FigureFormat,
  FigureResolution,
} from "@repo/ui/components/charts/figure-export";
import {
  FIGURE_RESOLUTIONS,
  PngFigureAllocationError,
  PngFigureTooLargeError,
  downloadChartFigure,
} from "@repo/ui/components/charts/figure-export";
import { Checkbox } from "@repo/ui/components/checkbox";
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@repo/ui/components/dialog";
import { Label } from "@repo/ui/components/label";
import { RadioGroup, RadioGroupItem } from "@repo/ui/components/radio-group";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@repo/ui/components/select";

interface ExportFigureDialogProps {
  source: ChartFigureSource | null;
  name: string;
  chartPath: string;
  onClose: () => void;
  restoreFocus: () => void;
}

export function ExportFigureDialog({
  source,
  name,
  chartPath,
  onClose,
  restoreFocus,
}: ExportFigureDialogProps) {
  const { t } = useTranslation("experimentVisualizations");
  const { t: tCommon } = useTranslation("common");
  const id = useId();
  const [format, setFormat] = useState<FigureFormat>("png");
  const [dpi, setDpi] = useState<FigureResolution>(300);
  const [includeCaption, setIncludeCaption] = useState(false);
  const [isExporting, setIsExporting] = useState(false);
  const [failure, setFailure] = useState<
    PngFigureTooLargeError | PngFigureAllocationError | "generic" | null
  >(null);
  const exporting = useRef(false);

  const handleDownload = async () => {
    if (!source || exporting.current) return;

    exporting.current = true;
    setIsExporting(true);
    setFailure(null);
    try {
      const caption = includeCaption
        ? { name, url: new URL(chartPath, window.location.origin).href }
        : undefined;
      const options: FigureExportOptions =
        format === "png" ? { format, dpi, caption } : { format, caption };
      await downloadChartFigure(source, name, options);
      onClose();
    } catch (error) {
      setFailure(
        error instanceof PngFigureTooLargeError || error instanceof PngFigureAllocationError
          ? error
          : "generic",
      );
    } finally {
      exporting.current = false;
      setIsExporting(false);
    }
  };

  let failureMessage: string | undefined;
  if (failure === "generic") {
    failureMessage = t("workspace.exportFigure.error");
  } else if (failure instanceof PngFigureAllocationError) {
    failureMessage = t("workspace.exportFigure.pngAllocationError");
  } else if (failure) {
    failureMessage = failure.lowerDpi
      ? t("workspace.exportFigure.useLowerDpi", { dpi: failure.lowerDpi })
      : t("workspace.exportFigure.useSvg");
  }

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !exporting.current) onClose();
      }}
    >
      <DialogContent
        aria-describedby={undefined}
        showCloseButton={false}
        onCloseAutoFocus={(event) => {
          event.preventDefault();
          restoreFocus();
        }}
      >
        <DialogHeader>
          <DialogTitle>{t("workspace.exportFigure.title")}</DialogTitle>
        </DialogHeader>

        <div className="space-y-4">
          <div className="space-y-2">
            <Label id={`${id}-format`}>{t("workspace.exportFigure.format")}</Label>
            <RadioGroup
              aria-labelledby={`${id}-format`}
              className="flex gap-6"
              value={format}
              disabled={isExporting}
              onValueChange={(value) => {
                setFormat(value === "svg" ? "svg" : "png");
                setFailure(null);
              }}
            >
              <Label className="gap-2">
                <RadioGroupItem value="png" /> PNG
              </Label>
              <Label className="gap-2">
                <RadioGroupItem value="svg" /> SVG
              </Label>
            </RadioGroup>
          </div>

          {format === "png" && (
            <div className="space-y-2">
              <Label htmlFor={`${id}-resolution`}>{t("workspace.exportFigure.resolution")}</Label>
              <Select
                value={String(dpi)}
                disabled={isExporting}
                onValueChange={(value) => {
                  const resolution = FIGURE_RESOLUTIONS.find((item) => String(item) === value);
                  if (resolution) {
                    setDpi(resolution);
                    setFailure(null);
                  }
                }}
              >
                <SelectTrigger id={`${id}-resolution`}>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {FIGURE_RESOLUTIONS.map((resolution) => (
                    <SelectItem key={resolution} value={String(resolution)}>
                      {t("workspace.exportFigure.dpi", { dpi: resolution })}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          )}
          <p className="text-muted-foreground text-sm">
            {t(
              format === "svg"
                ? "workspace.exportFigure.webglNotice"
                : "workspace.exportFigure.webglPngNotice",
            )}
          </p>

          <Label className="gap-2">
            <Checkbox
              checked={includeCaption}
              disabled={isExporting}
              onCheckedChange={(checked) => {
                setIncludeCaption(checked === true);
                setFailure(null);
              }}
            />
            {t("workspace.exportFigure.caption")}
          </Label>
          {failureMessage && (
            <p role="alert" className="text-destructive text-sm">
              {failureMessage}
            </p>
          )}
        </div>

        <DialogFooter>
          <Button variant="outline" onClick={onClose} disabled={isExporting}>
            {tCommon("common.cancel")}
          </Button>
          <Button onClick={handleDownload} disabled={!source || isExporting}>
            {t(
              isExporting
                ? "workspace.exportFigure.downloading"
                : "workspace.exportFigure.download",
            )}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
