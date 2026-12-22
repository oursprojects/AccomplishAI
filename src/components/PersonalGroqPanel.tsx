"use client";

import { useEffect, useState } from "react";
import { parseJsonResponse } from "@/lib/client-json";
import { Button } from "@/components/ui/button";
import { AppIcon } from "@/components/icons/AppIcon";

type Usage = { available: boolean; keySuffix: string | null; today: number; total: number };
const endpoint = "/api/personal-groq";

async function loadUsage(signal?: AbortSignal) {
  const response = await fetch(endpoint, { cache: "no-store", signal });
  const body = await parseJsonResponse<Usage & { error?: string }>(response);
  if (!response.ok || !body) throw new Error(body?.error ?? "Could not load your Groq connection.");
  return body;
}

export function PersonalGroqPanel() {
  const [usage, setUsage] = useState<Usage | null>(null);
  const [busy, setBusy] = useState(false);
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

  async function disconnect() {
    if (busy) return;
    setBusy(true);
    setError("");
    try {
      const response = await fetch(endpoint, { method: "DELETE" });
      if (!response.ok) throw new Error("Could not disconnect the saved Groq key. Try again.");
      setUsage((previous) => previous ? { ...previous, keySuffix: null } : previous);
      setNotice("Personal Groq disconnected.");
    } catch {
      setError("Could not disconnect the saved Groq key. Try again.");
    } finally {
      setBusy(false);
    }
  }

  if (loading || (!usage?.keySuffix && !usage?.total && !notice && !error)) return null;

  return (
    <section className="workspace-section space-y-3">
      <header>
        <h2 className="workspace-section-heading"><AppIcon name="key" /> Personal Groq</h2>
        <p className="mt-1 text-sm text-secondary-ink">
          Chat and report drafts now use FreeAI. Saved Groq keys are inactive.
        </p>
      </header>
      <div className="space-y-4">
        {error && <p role="alert" className="text-sm text-danger">{error}</p>}
        {notice && <p role="status" className="text-sm text-positive">{notice}</p>}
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
                <p className="text-sm font-medium text-foreground">Saved key ending in {usage.keySuffix}</p>
                <div className="flex flex-wrap gap-2">
                  <Button type="button" variant="outline" disabled={busy} onClick={() => void disconnect()}>
                    {busy ? "Disconnecting…" : "Disconnect"}
                  </Button>
                </div>
              </div>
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
