"use client";

import { useState } from "react";
import { AppIcon } from "@/components/icons/AppIcon";
import { Button } from "@/components/ui/button";

type CheckResult = {
  status: "verified" | "untracked" | "mismatch";
  revisions: number;
  latestHash: string | null;
  recordedAt: string | null;
};

export function ReportIntegrityButton({ reportId }: { reportId: string }) {
  const [result, setResult] = useState<CheckResult | null>(null);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");

  async function verify() {
    setPending(true);
    setResult(null);
    setError("");
    try {
      const response = await fetch(`/api/reports/${encodeURIComponent(reportId)}/integrity`, {
        signal: AbortSignal.timeout(8000), cache: "no-store",
      });
      const body = await response.json() as CheckResult & { error?: string };
      if (!response.ok) throw new Error(body.error ?? "Could not verify this report.");
      setResult(body);
    } catch (failure) {
      setError(failure instanceof Error && failure.name === "Error" ? failure.message : "Could not check the report. Try again.");
    } finally {
      setPending(false);
    }
  }

  return (
    <div>
      <Button type="button" variant="ghost" onClick={() => void verify()} disabled={pending}>
        <AppIcon name="shield" className="size-4" /> {pending ? "Checking…" : "Verify revisions"}
      </Button>
      {error && <p role="alert" className="text-sm text-danger">{error}</p>}
      {result && <div role="status" className="border-t border-line py-2 text-sm">
        {result.status === "verified" && <p className="text-positive">{result.revisions} verified {result.revisions === 1 ? "revision" : "revisions"}</p>}
        {result.status === "mismatch" && <p className="text-danger">The latest saved report and revision history did not match.</p>}
        {result.status === "untracked" && <p>Revision tracking starts with the next change to this report.</p>}
        {result.latestHash && <p className="mt-1 break-all font-mono text-xs text-secondary-ink">SHA-256 {result.latestHash}</p>}
      </div>}
    </div>
  );
}
