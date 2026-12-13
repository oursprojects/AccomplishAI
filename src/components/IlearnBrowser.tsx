"use client";
import { useEffect, useRef, useState } from "react";
import type { BrowserEvent, HubData } from "@/lib/ilearn-hub";
import { Button } from "./ui/button";
import { IlearnBrowserSetup } from "./IlearnBrowserSetup";
import { AppIcon } from "./icons/AppIcon";

type View = { url: string; expires: number };
export function IlearnBrowser({
  mode,
  disabled,
  imported,
  onImport,
  onClear,
  onActive,
}: {
  mode: "ready" | "saved" | "setup";
  disabled: boolean;
  imported: boolean;
  onImport: (data: HubData) => void;
  onClear: () => void;
  onActive: (busy: boolean) => void;
}) {
  const [saved, setSaved] = useState(mode === "saved");
  const [configuring, setConfiguring] = useState(false);
  const ready = mode === "ready" || saved;
  const controller = useRef<AbortController | null>(null);
  const [login, setLogin] = useState<View>();
  const [step, setStep] = useState<"idle" | "starting" | "login" | "reading">("idle");
  const [message, setMessage] = useState("");
  useEffect(
    () => () => {
      controller.current?.abort();
      controller.current = null;
    },
    [],
  );

  async function start() {
    if (!ready || controller.current || disabled || configuring) return;
    const active = new AbortController();
    controller.current = active;
    onActive(true);
    setStep("starting");
    setMessage("");
    try {
      const response = await fetch("/api/ilearn/browser", {
        method: "POST",
        cache: "no-store",
        redirect: "error",
        headers: { "X-iLearn-Action": "temporary-read" },
        signal: AbortSignal.any([active.signal, AbortSignal.timeout(225000)]),
      });
      if (!response.ok || !response.body) {
        const failure = await response.json().catch(() => null);
        setMessage(failure?.error ?? "Couldn’t start a temporary browser. Reload and try again.");
        return;
      }
      const reader = response.body.pipeThrough(new TextDecoderStream()).getReader();
      let buffer = "";
      while (!active.signal.aborted) {
        const { done, value } = await reader.read();
        if (done) break;
        buffer += value;
        let newline;
        while ((newline = buffer.indexOf("\n")) >= 0) {
          const event = JSON.parse(buffer.slice(0, newline)) as BrowserEvent;
          buffer = buffer.slice(newline + 1);
          if (active.signal.aborted) return;
          if (event.kind === "login") {
            setLogin(event);
            setStep("login");
          } else if (event.kind === "reading") {
            setStep("reading");
          } else if (event.kind === "result") {
            onImport(event.data);
            return;
          } else if (event.kind === "error") {
            setMessage(event.message);
            return;
          }
        }
      }
      setMessage("The session ended before the import finished. You can start a new one.");
    } catch {
      if (!active.signal.aborted)
        setMessage("The browser connection ended. Check your network or start another session.");
    } finally {
      if (controller.current === active) {
        controller.current = null;
        onActive(false);
        setLogin(undefined);
        setStep("idle");
      }
    }
  }
  const active = step !== "idle";
  const setup = (
    <IlearnBrowserSetup
      saved={saved}
      disabled={disabled}
      onBusy={setConfiguring}
      onChange={(connected) => {
        setSaved(connected);
        setMessage("");
      }}
    />
  );
  if (!ready)
    return (
      <details>
        <summary className="min-h-11 cursor-pointer py-3 font-semibold text-brand">
          Import with Browserbase
        </summary>
        <p className="text-secondary-ink">
          Live View may need a physical keyboard on mobile. Google may block remote sign-in.
        </p>
        {setup}
      </details>
    );
  if (imported && !active)
    return (
      <section
        className="flex flex-wrap items-center gap-2 border-y border-line py-2"
        aria-label="Temporary browser"
      >
        <span className="mr-auto text-secondary-ink">Browser closed · Data stays in this tab</span>
        <Button variant="outline" disabled={disabled} onClick={start}>
          Import again
        </Button>
        <Button variant="ghost" onClick={onClear}>
          Clear imported data
        </Button>
        {message && (
          <p className="w-full text-warning" role="alert">
            {message}
          </p>
        )}
      </section>
    );
  return (
    <section className="border-y border-line py-4" aria-label="Temporary browser">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="max-w-xl space-y-1">
          <h2 className="flex items-center gap-2 text-lg font-semibold">
            <AppIcon name="google" />
            Import through Browserbase
          </h2>
          <p className="text-secondary-ink">
            Import courses and updates in a three-minute Browserbase session. No calendar link needed.
          </p>
          <p className="text-sm text-secondary-ink">
            Live View may need a physical keyboard on mobile. Google may block remote sign-in.
          </p>
        </div>
        {!active && (
          <Button disabled={disabled || configuring} onClick={start}>
            <AppIcon name="globe" />
            Start temporary browser
          </Button>
        )}
        {active && (
          <Button variant="outline" onClick={() => controller.current?.abort()}>
            Cancel import
          </Button>
        )}
      </div>
      {mode !== "ready" && !active && setup}
      {step === "idle" && (
        <p className="mt-2 max-w-3xl text-xs leading-relaxed text-secondary-ink">
          Read-only import. Browserbase recording and logs are turned off. This connection can’t submit reports
          or send background alerts.
        </p>
      )}
      {step === "starting" && (
        <p role="status" className="mt-3">
          Checking free minutes and opening iLearn…
        </p>
      )}
      {step === "login" && login && (
        <div className="mt-3 space-y-3">
          <p role="status">
            Sign in manually in Browserbase, then open <strong>My courses</strong> on iLearn. Return here for
            your list. Keep this tab open.
          </p>
          <div className="flex flex-wrap items-center gap-3">
            <Button asChild>
              <a href={login.url} rel="noopener noreferrer" target="_blank">
                Open Browserbase Live View <AppIcon name="external-link" />
              </a>
            </Button>
            <span className="text-xs text-secondary-ink">
              Closes by {new Date(login.expires).toLocaleTimeString()}
            </span>
          </div>
          <p className="text-xs text-secondary-ink">
            Keep the private session link to yourself. If Google blocks the sign-in, cancel the import.
          </p>
        </div>
      )}
      {step === "reading" && (
        <p role="status" className="mt-3">
          Reading your course list, timeline and school notices…
        </p>
      )}
      {message && (
        <p role="alert" className="mt-3 text-warning">
          {message}
        </p>
      )}
    </section>
  );
}
