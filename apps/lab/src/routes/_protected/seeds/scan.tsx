import { useForm } from "@tanstack/react-form";
import { createFileRoute } from "@tanstack/react-router";
import { useCallback, useEffect, useRef, useState } from "react";

import { Button } from "../../../components/ui/button.tsx";
import { Input } from "../../../components/ui/input.tsx";
import { Label } from "../../../components/ui/label.tsx";
import { parseSeedScan, seedScanError } from "../../../modules/seeds/core/rules/scan.ts";
export const Route = createFileRoute("/_protected/seeds/scan")({
  component: Scan,
});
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
  const { labelOrigin } = Route.useRouteContext().seedCollection;
  const [camera, setCamera] = useState(false);
  const [ready, setReady] = useState(false);
  useEffect(() => {
    setReady(true);
  }, []);
  const [error, setError] = useState("");
  const video = useRef<HTMLVideoElement>(null);
  const scanning = useRef(false);
  const open = useCallback(
    (value: string) => {
      const target = parseSeedScan(value, labelOrigin);
      if (!target) {
        setError(seedScanError(value, labelOrigin));
        return false;
      }
      scanning.current = false;
      setCamera(false);
      if (target.kind === "seed") void navigate({ to: "/l/$code", params: { code: target.code } });
      else void navigate({ to: "/assets/$tag", params: { tag: target.tag } });
      return true;
    },
    [navigate, labelOrigin],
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
          throw new Error(
            "This browser does not support camera QR scanning. Enter the code below.",
          );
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
          if (results.some((result) => open(result.rawValue))) return;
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
      <h1>Scan a label</h1>
      <p className="text-sm text-muted-foreground">
        Scan a seed or instrument QR label, or enter its printed code.
      </p>
      <Button
        className="transition-none"
        data-attr="scan-open"
        disabled={!ready}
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
        <fieldset disabled={!ready} className="space-y-3">
          <form.Field
            name="tag"
            validators={{
              onChange: ({ value }) => (value.trim() ? undefined : "A label code is required"),
            }}
          >
            {(field) => (
              <div className="space-y-2">
                <Label htmlFor="scan-tag">Label code or QR URL</Label>
                <Input
                  disabled={!ready}
                  id="scan-tag"
                  placeholder="S0123ABYZ"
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
          <Button className="transition-none" disabled={!ready} type="submit">
            Open label
          </Button>
        </fieldset>
      </form>
      {error && (
        <p role="alert" className="text-sm text-destructive">
          {error}
        </p>
      )}
    </main>
  );
}
