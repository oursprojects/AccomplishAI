"use client";

import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { AppIcon } from "@/components/icons/AppIcon";
import { parseJsonResponse } from "@/lib/client-json";

const endpoint = "/api/chatgpt-local";
const usageUrl = "https://chatgpt.com/settings/usage";
type Connection = { available: boolean; selected?: boolean; connected?: boolean; email?: string | null; error?: string };

const callbackMessages: Record<string, string> = {
  connected: "ChatGPT is connected. Open your assistant or a report to start using your plan.",
  cancelled: "Sign-in was cancelled. You can try again.",
  "plan-required": "Plan usage was skipped or unavailable. Choose an eligible ChatGPT account and allow plan usage.",
  error: "The ChatGPT connection could not be completed. Start a fresh sign-in from this page.",
};

async function loadConnection() {
  const response = await fetch(endpoint, { cache: "no-store" });
  const result = await parseJsonResponse<Connection>(response);
  if (!response.ok || !result) throw new Error(result?.error ?? "Could not load the ChatGPT connection.");
  return result;
}

export function LocalChatGptPanel() {
  const [status, setStatus] = useState<Connection | null>(null);
  const [busy, setBusy] = useState<"POST" | "DELETE" | null>(null);
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");

  useEffect(() => {
    const url = new URL(window.location.href);
    const result = url.searchParams.get("chatgpt");
    void loadConnection().then((connection) => {
      setStatus(connection);
      if (!result) return;
      setNotice(Object.hasOwn(callbackMessages, result) ? callbackMessages[result] : "");
      url.searchParams.delete("chatgpt");
      window.history.replaceState(null, "", url);
    }).catch((err) => setError(err instanceof Error ? err.message : "Could not load ChatGPT connection."));
  }, []);

  async function changeConnection(method: "POST" | "DELETE") {
    setBusy(method);
    setError("");
    setNotice("");
    try {
      const res = await fetch(endpoint, { method });
      const result = await parseJsonResponse<{ authorize?: string; revoked?: boolean; error?: string }>(res);
      if (!res.ok || !result) throw new Error(result?.error ?? "Could not update the ChatGPT connection.");
      if (method === "POST" && result.authorize) {
        window.location.assign(result.authorize);
        return;
      }
      if (method === "POST") throw new Error("No sign-in link was returned. Try again.");
      setStatus(await loadConnection());
      setNotice(result.revoked
        ? "ChatGPT disconnected."
        : "ChatGPT disconnected from this computer. You can also revoke access in ChatGPT’s usage settings.");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not update ChatGPT connection.");
    } finally {
      setBusy(null);
    }
  }

  if (!status?.available && !error) return null;

  return (
    <section className="workspace-section space-y-3">
      <header>
        <h2 className="workspace-section-heading"><AppIcon name="assistant" /> ChatGPT plan</h2>
        <p className="mt-1 text-sm text-secondary-ink">
          Connect on this computer to use your ChatGPT plan for assistant chat and drafting reports.
          The prompts and relevant report fields are sent to OpenAI when you use these features.
        </p>
      </header>
      <div className="space-y-3">
        {status?.connected && (
          <p className="text-sm font-medium text-foreground">
            {status.email ? `Connected as ${status.email}` : "ChatGPT connected"}
          </p>
        )}
        {status?.selected && !status.connected && (
          <p className="text-sm text-warning">Reconnect to resume using your ChatGPT plan.</p>
        )}
        {notice && <p role="status" className="text-sm text-secondary-ink">{notice}</p>}
        {error && <p role="alert" className="text-sm text-danger">{error}</p>}
        <div className="flex flex-wrap gap-2">
          <Button type="button" disabled={busy !== null} onClick={() => void changeConnection("POST")} data-oai-siwc-button="">
            {busy === "POST" ? "Opening sign-in…" : status?.selected ? "Reconnect" : "Continue with ChatGPT"}
          </Button>
          {status?.selected && (
            <Button type="button" variant="outline" disabled={busy !== null} onClick={() => void changeConnection("DELETE")}>
              {busy === "DELETE" ? "Disconnecting…" : "Disconnect"}
            </Button>
          )}
          {(status?.selected || notice) && (
            <Button variant="ghost" asChild>
              <a href={usageUrl} target="_blank" rel="noopener noreferrer">Manage ChatGPT usage</a>
            </Button>
          )}
        </div>
      </div>
    </section>
  );
}
