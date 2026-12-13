import { useForm } from "@tanstack/react-form";
import { createFileRoute } from "@tanstack/react-router";
import { useCallback, useEffect, useRef, useState } from "react";

import { Button } from "../../components/ui/button.tsx";
import { Input } from "../../components/ui/input.tsx";
import { Label } from "../../components/ui/label.tsx";
import { captureAnalytics } from "../../modules/analytics/presentation/analytics-client.ts";
export const Route = createFileRoute("/_protected/scan")({ component: Scan });
interface BarcodeReader {
  detect(source: HTMLVideoElement): Promise<{ rawValue: string }[]>;
}
declare global {
  interface Window {
    BarcodeDetector?: new (options: { formats: string[] }) => BarcodeReader;
  }
}
function Scan() {
  const navigate = Route.useNavigate();
  const [camera, setCamera] = useState(false);
  const [error, setError] = useState("");
  const video = useRef<HTMLVideoElement>(null);
  const scanning = useRef(false);
  const open = useCallback(
    (value: string, method: "camera" | "manual" = "manual") => {
      let tag = value.trim().toUpperCase();
      try {
        const url = new URL(value);
        tag = decodeURIComponent(url.pathname.split("/assets/")[1] ?? "").toUpperCase();
      } catch {
        /* A printed tag is also accepted. */
      }
      if (!/^[A-Z]{2,8}-\d+$/.test(tag)) {
        setError("Enter a printed asset tag, for example AMB-0001.");
        return false;
      }
      scanning.current = false;
      setCamera(false);
      captureAnalytics("scan_used", { method });
      void navigate({ to: "/assets/$tag", params: { tag } });
      return true;
    },
    [navigate],
  );
  const form = useForm({
    defaultValues: { tag: "" },
    onSubmit: ({ value }) => open(value.tag),
  });
  useEffect(() => {
    if (!camera) return;
    scanning.current = true;
    let stream: MediaStream | undefined;
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout>;
    async function start() {
      try {
        const Detector = window.BarcodeDetector;
        if (!Detector)
          throw new Error("This browser does not support camera QR scanning. Enter the tag below.");
        stream = await navigator.mediaDevices.getUserMedia({
          video: { facingMode: "environment" },
        });
        if (cancelled) {
          for (const track of stream.getTracks()) track.stop();
          return;
        }
        if (!video.current) return;
        video.current.srcObject = stream;
        await video.current.play();
        if (cancelled || !scanning.current) return;
        const detector = new Detector({ formats: ["qr_code"] });
        async function scan() {
          if (cancelled || !scanning.current || !video.current) return;
          const results = await detector.detect(video.current);
          if (cancelled || !scanning.current) return;
          if (results.some((result) => open(result.rawValue, "camera"))) return;
          timer = setTimeout(() => {
            void scan().catch((reason) => {
              if (cancelled || !scanning.current) return;
              setError(reason instanceof Error ? reason.message : "Camera scan failed");
              scanning.current = false;
              setCamera(false);
            });
          }, 250);
        }
        await scan();
      } catch (reason) {
        if (cancelled || !scanning.current) return;
        setError(reason instanceof Error ? reason.message : "Camera could not start");
        setCamera(false);
        scanning.current = false;
      }
    }
    void start();
    return () => {
      cancelled = true;
      scanning.current = false;
      clearTimeout(timer);
      for (const track of stream?.getTracks() ?? []) track.stop();
    };
  }, [camera, open]);
  return (
    <main className="max-w-lg">
      <h1>Scan an instrument</h1>
      <p className="text-sm text-muted-foreground">Scan the QR label or enter its asset tag.</p>
      <Button
        data-attr="scan-open"
        onClick={() => {
          setError("");
          if (camera) scanning.current = false;
          setCamera((value) => !value);
        }}
      >
        {camera ? "Stop camera" : "Start camera"}
      </Button>
      {camera && (
        <video ref={video} muted playsInline className="aspect-square w-full rounded-md bg-muted">
          <track kind="captions" />
        </video>
      )}
      <form
        className="space-y-3"
        onSubmit={(event) => {
          event.preventDefault();
          void form.handleSubmit();
        }}
      >
        <form.Field
          name="tag"
          validators={{
            onChange: ({ value }) => (value.trim() ? undefined : "Asset tag is required"),
          }}
        >
          {(field) => (
            <div className="space-y-2">
              <Label htmlFor="scan-tag">Asset tag</Label>
              <Input
                id="scan-tag"
                placeholder="AMB-0001"
                value={field.state.value}
                onChange={(event) => field.handleChange(event.target.value)}
                onBlur={field.handleBlur}
              />
              {field.state.meta.errors.map((message) => (
                <p key={String(message)} className="text-destructive">
                  {message}
                </p>
              ))}
            </div>
          )}
        </form.Field>
        <Button type="submit">Open instrument</Button>
      </form>
      {error && (
        <p role="alert" className="text-sm text-destructive">
          {error}
        </p>
      )}
    </main>
  );
}
