"use client";

import { useState } from "react";
import { useClerk } from "@clerk/nextjs";
import { Loader2, Trash2 } from "lucide-react";
import { AppIcon } from "@/components/icons/AppIcon";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";

export interface ConnectedGoogleInfo {
  email: string;
  displayName: string;
  imageUrl: string | null;
  verified: boolean;
}

interface AccountSecurityPanelProps {
  connectedGoogle: ConnectedGoogleInfo | null;
  userEmail: string;
  isAdmin: boolean;
}

export function AccountSecurityPanel({
  connectedGoogle,
  userEmail,
  isAdmin,
}: AccountSecurityPanelProps) {
  const { signOut } = useClerk();
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [confirmWord, setConfirmWord] = useState("");
  const [deleting, setDeleting] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);

  async function handleConfirmDelete() {
    if (confirmWord.trim() !== "DELETE" || deleting) return;
    setDeleting(true);
    setDeleteError(null);
    try {
      const res = await fetch("/api/profile", {
        method: "DELETE",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ confirmText: "DELETE" }),
      });
      const json = (await res.json().catch(() => ({}))) as { error?: string };
      if (!res.ok) {
        setDeleteError(json.error ?? "Failed to delete account.");
        setDeleting(false);
        return;
      }
      await signOut({ redirectUrl: "/login?notice=deleted" });
    } catch {
      setDeleteError("Network error while deleting account.");
      setDeleting(false);
    }
  }

  return (
    <div className="space-y-5 mt-6">
      {/* Connected Google Account Information */}
      <Card className="p-6 space-y-4">
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <AppIcon name="google" className="size-5 shrink-0" />
            <div>
              <h2 className="text-base font-medium text-foreground">Connected Google Account</h2>
              <p className="text-xs text-secondary-ink">
                Google sign-in status linked to your Accomplish AI profile.
              </p>
            </div>
          </div>
          {connectedGoogle ? (
            <Badge variant="success" className="gap-1 shrink-0">
              <AppIcon name="approval" className="size-3.5" />
              <span>Connected</span>
            </Badge>
          ) : (
            <Badge variant="outline" className="shrink-0">
              Not connected
            </Badge>
          )}
        </div>

        {connectedGoogle ? (
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-line bg-canvas px-4 py-3">
            <div className="flex items-center gap-3 min-w-0">
              {connectedGoogle.imageUrl ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img
                  src={connectedGoogle.imageUrl}
                  alt={connectedGoogle.displayName || "Google avatar"}
                  className="size-10 rounded-full border border-control object-cover shrink-0"
                />
              ) : (
                <div className="size-10 rounded-full border border-control bg-white flex items-center justify-center shrink-0">
                  <AppIcon name="google" className="size-5" />
                </div>
              )}
              <div className="min-w-0">
                <p className="text-sm font-medium text-foreground truncate">
                  {connectedGoogle.displayName || "Google Account"}
                </p>
                <p className="font-mono text-xs text-secondary-ink truncate">{connectedGoogle.email}</p>
              </div>
            </div>
            <span className="inline-flex items-center gap-1.5 text-xs font-medium text-positive">
              <AppIcon name="shield" className="size-3.5" />
              <span>{connectedGoogle.verified ? "Verified OAuth email" : "Google linked"}</span>
            </span>
          </div>
        ) : (
          <div className="rounded-xl border border-dashed border-control bg-canvas/70 px-4 py-3 text-xs text-secondary-ink">
            Signed in as <span className="font-mono font-medium text-foreground">{userEmail}</span>. When you sign in
            with a Google account that uses this approved email, your Google identity automatically links here.
          </div>
        )}
      </Card>

      {/* Danger Zone — Delete Account */}
      <Card className="p-6 border-danger-line bg-danger-soft/40 space-y-3">
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
          <div className="flex items-start gap-2.5">
            <AppIcon name="delete-user" className="size-5 shrink-0 mt-0.5" />
            <div>
              <h2 className="text-base font-medium text-danger">Delete Account</h2>
              <p className="text-xs text-danger mt-0.5 leading-relaxed">
                {isAdmin
                  ? "Primary administrator accounts are protected from self-deletion."
                  : "Permanently remove your profile, uploaded DOCX templates, and all saved weekly reports."}
              </p>
            </div>
          </div>
          <Button
            type="button"
            variant="destructive"
            size="sm"
            disabled={isAdmin}
            onClick={() => {
              setConfirmWord("");
              setDeleteError(null);
              setConfirmOpen(true);
            }}
            className="shrink-0"
          >
            <AppIcon name="delete-user" className="size-4" />
            <span>Delete account</span>
          </Button>
        </div>
      </Card>

      <Dialog open={confirmOpen} onOpenChange={(o) => !deleting && setConfirmOpen(o)}>
        <DialogContent className="sm:max-w-[440px]">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2 text-danger">
              <AppIcon name="warning" className="size-5 shrink-0" />
              <span>Permanently delete your account?</span>
            </DialogTitle>
            <DialogDescription className="text-xs text-secondary-ink leading-relaxed pt-1">
              This action cannot be undone. All of your weekly accomplishment reports, uploaded templates, usage history,
              and login access for <span className="font-mono font-medium text-foreground">{userEmail}</span> will be
              permanently erased.
            </DialogDescription>
          </DialogHeader>

          <div className="space-y-2 py-2">
            <label htmlFor="delete-confirm-word" className="block text-xs font-medium text-foreground">
              Type <span className="font-mono font-semibold text-danger">DELETE</span> to confirm
            </label>
            <Input
              id="delete-confirm-word"
              type="text"
              value={confirmWord}
              onChange={(e) => setConfirmWord(e.target.value)}
              placeholder="DELETE"
              autoComplete="off"
              className="font-mono"
            />
            {deleteError && <p className="text-xs text-danger">{deleteError}</p>}
          </div>

          <DialogFooter className="gap-2 sm:gap-2">
            <Button
              type="button"
              variant="outline"
              disabled={deleting}
              onClick={() => setConfirmOpen(false)}
            >
              Cancel
            </Button>
            <Button
              type="button"
              variant="destructive"
              disabled={confirmWord.trim() !== "DELETE" || deleting}
              onClick={() => void handleConfirmDelete()}
            >
              {deleting ? (
                <>
                  <Loader2 className="size-4 animate-spin" />
                  <span>Deleting…</span>
                </>
              ) : (
                <>
                  <Trash2 className="size-4" />
                  <span>Confirm deletion</span>
                </>
              )}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
