"use client";

import { useState } from "react";
import { useClerk } from "@clerk/nextjs";
import { Loader2, Trash2 } from "lucide-react";
import { Icons8Icon } from "@/components/icons/Icons8Icon";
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
            <Icons8Icon name="google" className="size-5 shrink-0" />
            <div>
              <h2 className="text-base font-medium text-[#1F1B16]">Connected Google Account</h2>
              <p className="text-xs text-[#5E554A]">
                Google sign-in status linked to your Accomplish AI profile.
              </p>
            </div>
          </div>
          {connectedGoogle ? (
            <Badge variant="success" className="gap-1 shrink-0">
              <Icons8Icon name="approval" className="size-3.5" />
              <span>Connected</span>
            </Badge>
          ) : (
            <Badge variant="outline" className="shrink-0">
              Not connected
            </Badge>
          )}
        </div>

        {connectedGoogle ? (
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[#E6DFD3] bg-[#F7F4EE] px-4 py-3">
            <div className="flex items-center gap-3 min-w-0">
              {connectedGoogle.imageUrl ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img
                  src={connectedGoogle.imageUrl}
                  alt={connectedGoogle.displayName || "Google avatar"}
                  className="size-10 rounded-full border border-[#D9D2C5] object-cover shrink-0"
                />
              ) : (
                <div className="size-10 rounded-full border border-[#D9D2C5] bg-white flex items-center justify-center shrink-0">
                  <Icons8Icon name="google" className="size-5" />
                </div>
              )}
              <div className="min-w-0">
                <p className="text-sm font-medium text-[#1F1B16] truncate">
                  {connectedGoogle.displayName || "Google Account"}
                </p>
                <p className="font-mono text-xs text-[#5E554A] truncate">{connectedGoogle.email}</p>
              </div>
            </div>
            <span className="inline-flex items-center gap-1.5 text-xs font-medium text-[#14532D]">
              <Icons8Icon name="shield" className="size-3.5" />
              <span>{connectedGoogle.verified ? "Verified OAuth email" : "Google linked"}</span>
            </span>
          </div>
        ) : (
          <div className="rounded-xl border border-dashed border-[#D9D2C5] bg-[#F7F4EE]/70 px-4 py-3 text-xs text-[#5E554A]">
            Signed in as <span className="font-mono font-medium text-[#1F1B16]">{userEmail}</span>. When you sign in
            with a Google account that uses this approved email, your Google identity automatically links here.
          </div>
        )}
      </Card>

      {/* Danger Zone — Delete Account */}
      <Card className="p-6 border-[#FECACA] bg-[#FEF2F2]/40 space-y-3">
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
          <div className="flex items-start gap-2.5">
            <Icons8Icon name="delete-user" className="size-5 shrink-0 mt-0.5" />
            <div>
              <h2 className="text-base font-medium text-[#991B1B]">Delete Account</h2>
              <p className="text-xs text-[#7F1D1D] mt-0.5 leading-relaxed">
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
            <Icons8Icon name="delete-user" className="size-4" />
            <span>Delete account</span>
          </Button>
        </div>
      </Card>

      <Dialog open={confirmOpen} onOpenChange={(o) => !deleting && setConfirmOpen(o)}>
        <DialogContent className="sm:max-w-[440px]">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2 text-[#991B1B]">
              <Icons8Icon name="warning" className="size-5 shrink-0" />
              <span>Permanently delete your account?</span>
            </DialogTitle>
            <DialogDescription className="text-xs text-[#5E554A] leading-relaxed pt-1">
              This action cannot be undone. All of your weekly accomplishment reports, uploaded templates, usage history,
              and login access for <span className="font-mono font-medium text-[#1F1B16]">{userEmail}</span> will be
              permanently erased.
            </DialogDescription>
          </DialogHeader>

          <div className="space-y-2 py-2">
            <label htmlFor="delete-confirm-word" className="block text-xs font-medium text-[#1F1B16]">
              Type <span className="font-mono font-semibold text-[#991B1B]">DELETE</span> to confirm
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
            {deleteError && <p className="text-xs text-[#991B1B]">{deleteError}</p>}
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
