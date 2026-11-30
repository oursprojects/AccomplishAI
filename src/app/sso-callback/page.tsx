"use client";

import { Suspense, useEffect, useRef, useState } from "react";
import { useSearchParams } from "next/navigation";
import { useClerk } from "@clerk/nextjs";
import { Loader2 } from "lucide-react";
import { sanitizeRedirectPath } from "@/lib/redirect-safety";

function boundedSignOut(signOut: () => Promise<void>, timeoutMs = 1200): Promise<void> {
  return Promise.race([
    signOut().catch(() => {}),
    new Promise<void>((resolve) => setTimeout(resolve, timeoutMs)),
  ]);
}

function SsoCallbackHandler() {
  const { loaded, handleRedirectCallback, signOut } = useClerk();
  const searchParams = useSearchParams();
  const startedRef = useRef(false);
  const [statusText, setStatusText] = useState("Checking your account access…");

  useEffect(() => {
    if (!loaded || startedRef.current) return;
    startedRef.current = true;

    const safeNext = sanitizeRedirectPath(searchParams.get("next"), "/");
    const intent = searchParams.get("intent") === "request" ? "request" : "signin";
    const grant = searchParams.get("grant") ?? "";

    async function completeOAuth() {
      try {
        await Promise.race([
          handleRedirectCallback(
            {
              signInFallbackRedirectUrl: "/sso-callback",
              signUpFallbackRedirectUrl: "/sso-callback",
            },
            () => Promise.resolve(),
          ),
          new Promise<never>((_, reject) => setTimeout(() => reject(new Error("Callback timed out")), 9000)),
        ]);
      } catch (err) {
        console.error("[sso-callback handleRedirectCallback]", err);
        setStatusText("Returning to login…");
        await boundedSignOut(signOut);
        window.location.replace("/login?error=oauth_failed");
        return;
      }

      try {
        const res = await fetch("/api/auth/oauth-complete", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ intent, grant }),
        });
        const data = (await res.json()) as {
          approved?: boolean;
          reason?: string;
          email?: string;
        };

        if (data.approved) {
          setStatusText("Opening workspace…");
          window.location.replace(safeNext);
          return;
        }

        // Not approved yet (no account, pending, rejected, or just requested) -> sign out without blocking navigation
        setStatusText("Returning to login…");
        const reason = data.reason ?? "no_account";
        const emailParam = data.email ? `&email=${encodeURIComponent(data.email)}` : "";

        const redirectTarget =
          reason === "request_sent" || reason === "already_pending"
            ? `/login?notice=${reason}${emailParam}`
            : `/login?error=${reason}${emailParam}`;

        await boundedSignOut(signOut);
        window.location.replace(redirectTarget);
      } catch {
        setStatusText("Returning to login…");
        await boundedSignOut(signOut);
        window.location.replace("/login?error=oauth_failed");
      }
    }

    void completeOAuth();
  }, [loaded, handleRedirectCallback, searchParams, signOut]);

  return (
    <div className="min-h-dvh bg-[#F7F4EE] flex items-center justify-center p-6">
      <div className="flex flex-col items-center gap-3 rounded-xl border border-[#E6DFD3] bg-white px-6 py-5 shadow-sm">
        <Loader2 className="size-6 animate-spin text-[#1D4ED8]" />
        <p className="text-sm font-medium text-[#1F1B16]">{statusText}</p>
      </div>
    </div>
  );
}

export default function SsoCallbackPage() {
  return (
    <Suspense
      fallback={
        <div className="min-h-dvh bg-[#F7F4EE] flex items-center justify-center p-6">
          <Loader2 className="size-6 animate-spin text-[#1D4ED8]" />
        </div>
      }
    >
      <SsoCallbackHandler />
    </Suspense>
  );
}
