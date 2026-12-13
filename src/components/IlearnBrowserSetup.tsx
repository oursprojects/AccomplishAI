"use client";

import { useState } from "react";
import { Button } from "./ui/button";
import { AppIcon } from "./icons/AppIcon";

type Props = {
  saved: boolean;
  disabled: boolean;
  onChange: (saved: boolean) => void;
  onBusy: (pending: boolean) => void;
};

const field = "mt-1 block min-h-11 w-full rounded-ui border border-control bg-surface px-3 text-base font-normal";

export function IlearnBrowserSetup({ saved, disabled, onChange, onBusy }: Props) {
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const [minutes, setMinutes] = useState<number>();
  const [confirm, setConfirm] = useState(false);
  async function submit(form?: HTMLFormElement) {
    if (pending || disabled) return;
    setError("");
    if (!window.isSecureContext) {
      setError("Open the secure AccomplishAI site to connect the browser.");
      return;
    }
    const fields = form ? new FormData(form) : null;
    const payload = fields
      ? {
          action: "connect",
          apiKey: String(fields.get("providerKey")).trim(),
          projectId: String(fields.get("projectId")).trim(),
          freeProject: fields.has("freeProject"),
        }
      : { action: "remove" };
    if (form) (form.elements.namedItem("providerKey") as HTMLInputElement).value = "";
    setPending(true);
    onBusy(true);
    try {
      const response = await fetch("/api/ilearn/browser/setup", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
        cache: "no-store",
        redirect: "error",
        signal: AbortSignal.timeout(30000),
      });
      const result = await response.json().catch(() => null);
      if (!response.ok || !(form ? result?.connected : result?.removed)) {
        setError(result?.error ?? "Couldn’t update the browser connection. Reload and try again.");
        return;
      }
      setMinutes(result.minutes);
      setConfirm(false);
      onChange(!!form);
    } catch {
      setError("Couldn’t confirm the connection. Check your network and reload this page.");
    } finally {
      setPending(false);
      onBusy(false);
    }
  }

  return (
    <div className="mt-3 space-y-3">
      {saved ? (
        <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
          <p role="status" className="text-positive">
            Browserbase connected{minutes !== undefined ? " · " + minutes + " minutes used at setup" : ""}
          </p>
          {confirm ? (
            <div className="flex flex-wrap items-center gap-2">
              <Button disabled={disabled || pending} variant="destructive" onClick={() => void submit()}>
                Remove saved key
              </Button>
              <Button disabled={pending} variant="ghost" onClick={() => setConfirm(false)}>
                Keep connection
              </Button>
            </div>
          ) : (
            <button
              className="min-h-11 font-semibold text-secondary-ink underline"
              disabled={disabled || pending}
              onClick={() => setConfirm(true)}
            >
              Disconnect browser
            </button>
          )}
        </div>
      ) : (
        <div className="grid gap-5 pt-2 md:grid-cols-[minmax(0,25rem)_minmax(0,1fr)] md:gap-10">
          <div className="space-y-2 leading-relaxed">
            <h3 className="font-semibold">One-time browser setup</h3>
            <p>
              Use a private Browserbase Free project with billing off. The project owner can control its browsers,
              so use only a project you own.
            </p>
            <a
              href="https://www.browserbase.com/settings"
              target="_blank"
              rel="noreferrer"
              className="inline-flex min-h-11 items-center gap-1 font-semibold text-brand"
            >
              Open Browserbase settings <AppIcon name="external-link" />
            </a>
            <p className="text-secondary-ink">
              Copy the project’s API key here. AccomplishAI encrypts it in your private account settings.
              Connecting checks usage without starting a browser.
            </p>
          </div>
          <form
            method="post"
            autoComplete="off"
            className="max-w-md space-y-3"
            onSubmit={(e) => {
              e.preventDefault();
              void submit(e.currentTarget);
            }}
          >
            <label className="block font-semibold">
              Browserbase API key
              <input
                type="password"
                name="providerKey"
                className={field}
                autoComplete="off"
                spellCheck={false}
                autoCapitalize="none"
                required
                minLength={16}
                maxLength={256}
                disabled={pending}
              />
            </label>
            <label className="block font-semibold">
              Project ID <span className="font-normal text-secondary-ink">(only for multiple projects)</span>
              <input
                name="projectId"
                className={field}
                autoComplete="off"
                autoCapitalize="none"
                spellCheck={false}
                maxLength={36}
                disabled={pending}
              />
            </label>
            <label className="flex min-h-11 items-center gap-3">
              <input
                name="freeProject"
                required
                disabled={pending}
                type="checkbox"
                className="size-5 shrink-0 accent-brand"
              />
              I own this Free project and billing is off.
            </label>
            <Button type="submit" disabled={pending || disabled}>
              {pending ? "Checking project…" : "Connect free project"}
            </Button>
          </form>
        </div>
      )}
      {error && (
        <p role="alert" className="text-danger">
          {error}
        </p>
      )}
    </div>
  );
}
