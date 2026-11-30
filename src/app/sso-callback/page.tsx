"use client";

import { Suspense } from "react";
import Image from "next/image";
import { useRouter, useSearchParams } from "next/navigation";
import { HandleSSOCallback } from "@clerk/nextjs";
import { Loader2 } from "lucide-react";
import { sanitizeRedirectPath } from "@/lib/redirect-safety";

function SsoCallbackHandler() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const safeNext = sanitizeRedirectPath(searchParams.get("next"), "/");

  return (
    <HandleSSOCallback
      navigateToApp={({ session, decorateUrl }) => {
        if (session?.currentTask) {
          const taskDest = decorateUrl("/");
          if (taskDest.startsWith("http")) {
            window.location.href = taskDest;
          } else {
            router.replace(taskDest);
            router.refresh();
          }
          return;
        }
        const url = decorateUrl(safeNext);
        if (url.startsWith("http")) {
          window.location.href = url;
        } else {
          router.replace(url);
          router.refresh();
        }
      }}
      navigateToSignIn={() => {
        const suffix = safeNext !== "/" ? `&next=${encodeURIComponent(safeNext)}` : "";
        router.replace(`/login?mode=signin${suffix}`);
      }}
      navigateToSignUp={() => {
        const suffix = safeNext !== "/" ? `&next=${encodeURIComponent(safeNext)}` : "";
        router.replace(`/login?mode=signup${suffix}`);
      }}
    />
  );
}

export default function SsoCallbackPage() {
  return (
    <div className="min-h-dvh w-full flex flex-col items-center justify-center bg-[#F7F4EE] text-[#1F1B16] px-4">
      <div className="rounded-2xl border border-[#E6DFD3] bg-white px-7 py-6 shadow-[0_8px_24px_rgba(31,27,22,0.06)] flex flex-col items-center gap-3 text-center max-w-xs w-full">
        <Image src="/logo.png" alt="Accomplish AI" width={36} height={36} className="size-9 rounded-lg object-contain" priority />
        <div className="flex items-center gap-2 text-sm font-medium text-[#1F1B16]">
          <Loader2 className="size-4 animate-spin text-[#1D4ED8]" />
          <span>Completing Google sign-in…</span>
        </div>
        <p className="text-xs text-[#5E554A]">Preparing your OJT workspace</p>
      </div>
      <Suspense fallback={null}>
        <SsoCallbackHandler />
      </Suspense>
    </div>
  );
}
