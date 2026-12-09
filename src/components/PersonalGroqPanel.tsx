"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { parseJsonResponse } from "@/lib/client-json";
import { Button } from "@/components/ui/button";
import { AppIcon } from "@/components/icons/AppIcon";
import { Input } from "@/components/ui/input";

type Usage = { available: boolean; keySuffix: string | null; today: number; total: number };
const endpoint = "/api/personal-groq";

async function loadUsage(signal?: AbortSignal) {
  const response = await fetch(endpoint, { cache: "no-store", signal });
  const body = await parseJsonResponse<Usage & { error?: string }>(response);
  if (!response.ok || !body) throw new Error(body?.error ?? "Could not load your Groq connection.");
  return body;
}

export function PersonalGroqPanel() {
  const router = useRouter();
  const [usage, setUsage] = useState<Usage | null>(null);
  const [keyInput, setKeyInput] = useState("");
  const [editing, setEditing] = useState(false);
  const [busy, setBusy] = useState<"save" | "disconnect" | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  useEffect(() => {
    const controller = new AbortController();
    void loadUsage(controller.signal).then(setUsage).catch((err) => {
      if (!controller.signal.aborted) setError(err instanceof Error ? err.message : "Could not load your Groq usage.");
    }).finally(() => {
      if (!controller.signal.aborted) setLoading(false);
    });
    return () => controller.abort();
  }, []);

  async function refreshUsage() {
    setError("");
    setLoading(true);
    try {
      setUsage(await loadUsage());
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not load your Groq usage.");
    } finally {
      setLoading(false);
    }
  }

  async function changeKey(action: "save" | "disconnect") {
    if (busy !== null) return;
    setBusy(action);
    setError("");
    setNotice("");
    try {
      const response = await fetch(endpoint, action === "save" ? {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ apiKey: keyInput.trim() }),
      } : { method: "DELETE" });
      const body = await parseJsonResponse<{ keySuffix?: string | null; error?: string }>(response);
      if (!response.ok || body?.keySuffix === undefined) throw new Error(body?.error ?? "Could not update your Groq key.");
      const keySuffix = body.keySuffix;
      setUsage((previous) => previous ? { ...previous, keySuffix } : previous);
      setEditing(false);
      setKeyInput("");
      setNotice(action === "save"
        ? "Personal Groq connected. Your next chat or report draft will use your key."
        : "Personal Groq disconnected. Chat and drafting will use the workspace allowance.");
      router.refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not update your Groq key.");
    } finally {
      setBusy(null);
    }
  }

  return (
    <section className="workspace-section space-y-3">
      <header>
        <h2 className="workspace-section-heading"><AppIcon name="key" /> Personal Groq</h2>
        <p className="mt-1 text-sm text-secondary-ink">
          Use your own Groq API key for chat and report drafts. Your Groq organization’s limits apply.
        </p>
      </header>
      <div className="space-y-4">
        {loading && <p role="status" className="text-sm text-secondary-ink">Loading your Groq usage…</p>}
        {error && <p role="alert" className="text-sm text-danger">{error}</p>}
        {notice && <p role="status" className="text-sm text-positive">{notice}</p>}
        {!loading && usage?.available === false && (
          <p className="text-sm text-secondary-ink">Personal Groq connections are unavailable. Ask your workspace admin to enable them.</p>
        )}
        {!loading && !usage && error && (
          <Button type="button" variant="outline" onClick={() => void refreshUsage()}>Retry</Button>
        )}

        {usage?.available && (
          <>
            {(usage.keySuffix || usage.total > 0) && (
              <div className="space-y-2">
                <p className="text-sm text-secondary-ink">Completed prompts in AccomplishAI</p>
                <dl className="flex flex-wrap gap-x-8 gap-y-2">
                  <div className="workspace-record">
                    <dt className="text-xs text-secondary-ink">Today (Manila)</dt>
                    <dd className="text-xl font-semibold tabular-nums">{usage.today}</dd>
                  </div>
                  <div className="workspace-record">
                    <dt className="text-xs text-secondary-ink">All time</dt>
                    <dd className="text-xl font-semibold tabular-nums">{usage.total}</dd>
                  </div>
                </dl>
              </div>
            )}
            {usage.keySuffix && (
              <div className="space-y-2">
                <p className="text-sm font-medium text-foreground">Connected · Key ending in {usage.keySuffix}</p>
                <div className="flex flex-wrap gap-2">
                  {!editing && <Button type="button" variant="outline" disabled={busy !== null} onClick={() => setEditing(true)}>Replace key</Button>}
                  <Button type="button" variant="outline" disabled={busy !== null} onClick={() => void changeKey("disconnect")}>
                    {busy === "disconnect" ? "Disconnecting…" : "Disconnect"}
                  </Button>
                  <Button type="button" variant="ghost" disabled={busy !== null || loading} onClick={() => void refreshUsage()}>
                    Refresh usage
                  </Button>
                </div>
              </div>
            )}
            {(!usage.keySuffix || editing) && (
              <form className="space-y-2" onSubmit={(event) => {
                event.preventDefault();
                void changeKey("save");
              }}>
                <label htmlFor="personal-groq-key" className="text-sm font-medium text-foreground">Groq API key</label>
                <Input
                  id="personal-groq-key"
                  type="password"
                  required
                  autoComplete="new-password"
                  autoCapitalize="none"
                  spellCheck={false}
                  value={keyInput}
                  onChange={(event) => setKeyInput(event.target.value)}
                  placeholder="gsk_…"
                  className="field-name"
                />
                <div className="flex flex-wrap gap-2">
                  <Button type="submit" disabled={!keyInput.trim() || busy !== null}>
                    {busy === "save" ? "Checking key…" : usage.keySuffix ? "Save new key" : "Connect Groq"}
                  </Button>
                  {editing && <Button type="button" variant="ghost" disabled={busy !== null} onClick={() => {
                    setEditing(false);
                    setKeyInput("");
                  }}>Cancel</Button>}
                  <Button variant="ghost" asChild>
                    <a href="https://console.groq.com/keys" target="_blank" rel="noopener noreferrer">Get a Groq key</a>
                  </Button>
                </div>
              </form>
            )}
            <a href="https://console.groq.com/settings/limits" target="_blank" rel="noopener noreferrer" className="text-sm text-brand-strong underline underline-offset-4">
              View limits in Groq Console
            </a>
          </>
        )}
      </div>
    </section>
  );
}
