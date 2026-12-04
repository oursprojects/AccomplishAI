"use client";

import { useEffect, useState } from "react";
import Image from "next/image";
import { Download, Share, X } from "lucide-react";
import { Button } from "@/components/ui/button";

interface BeforeInstallPromptEvent extends Event {
  readonly platforms?: string[];
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: "accepted" | "dismissed"; platform: string }>;
}

const DISMISS_KEY = "accomplish-pwa-install-dismissed-until";

function isAlreadyStandalone(): boolean {
  if (typeof window === "undefined") return false;
  const mediaStandalone = window.matchMedia?.("(display-mode: standalone)").matches;
  const iosStandalone = Boolean((navigator as { standalone?: boolean }).standalone);
  return Boolean(mediaStandalone || iosStandalone);
}

function isIosMobile(): boolean {
  if (typeof navigator === "undefined") return false;
  const ua = navigator.userAgent || "";
  return /iPad|iPhone|iPod/.test(ua) && !("MSStream" in window);
}

function isMobileViewportOrUa(): boolean {
  if (typeof window === "undefined") return false;
  const mobileUa = /Android|webOS|iPhone|iPad|iPod|BlackBerry|IEMobile|Opera Mini/i.test(
    navigator.userAgent || "",
  );
  return mobileUa || window.innerWidth < 768;
}

export function PwaInstallBanner() {
  const [deferredPrompt, setDeferredPrompt] = useState<BeforeInstallPromptEvent | null>(null);
  const [visible, setVisible] = useState(false);
  const [iosGuide, setIosGuide] = useState(false);
  const [installing, setInstalling] = useState(false);

  useEffect(() => {
    if (typeof window === "undefined") return;

    // Register real Service Worker for PWA installability & static asset caching
    if ("serviceWorker" in navigator) {
      navigator.serviceWorker.register("/sw.js", { scope: "/" }).catch(() => {});
    }

    if (isAlreadyStandalone()) return;

    const dismissedUntil = Number(window.localStorage.getItem(DISMISS_KEY) || "0");
    const isDismissed = Number.isFinite(dismissedUntil) && dismissedUntil > Date.now();

    const onBeforeInstall = (e: Event) => {
      e.preventDefault();
      setDeferredPrompt(e as BeforeInstallPromptEvent);
      setIosGuide(false);
      if (!isDismissed && isMobileViewportOrUa()) {
        setVisible(true);
      }
    };

    const onAppInstalled = () => {
      setDeferredPrompt(null);
      setVisible(false);
    };

    window.addEventListener("beforeinstallprompt", onBeforeInstall);
    window.addEventListener("appinstalled", onAppInstalled);

    // Show iOS Add-to-Home-Screen card on mobile Safari since Apple does not fire beforeinstallprompt
    if (!isDismissed && isIosMobile()) {
      const timer = window.setTimeout(() => {
        setIosGuide(true);
        setVisible(true);
      }, 900);
      return () => {
        window.clearTimeout(timer);
        window.removeEventListener("beforeinstallprompt", onBeforeInstall);
        window.removeEventListener("appinstalled", onAppInstalled);
      };
    }

    return () => {
      window.removeEventListener("beforeinstallprompt", onBeforeInstall);
      window.removeEventListener("appinstalled", onAppInstalled);
    };
  }, []);

  function handleDismiss() {
    setVisible(false);
    try {
      // Suppress automatic popup for 7 days if user dismisses
      window.localStorage.setItem(DISMISS_KEY, String(Date.now() + 7 * 24 * 60 * 60 * 1000));
    } catch {
      // Ignore storage errors
    }
  }

  async function handleInstallClick() {
    if (!deferredPrompt || installing) return;
    setInstalling(true);
    try {
      await deferredPrompt.prompt();
      const choice = await deferredPrompt.userChoice;
      if (choice.outcome === "accepted") {
        setVisible(false);
      }
      setDeferredPrompt(null);
    } finally {
      setInstalling(false);
    }
  }

  if (!visible) return null;

  return (
    <div
      role="region"
      aria-label="Install Accomplish AI app"
      className="fixed bottom-3 left-3 right-3 z-40 mx-auto max-w-md rounded-2xl border border-[#D9D2C5] bg-white/95 backdrop-blur-md p-3.5 shadow-[0_12px_32px_rgba(31,27,22,0.16)]"
    >
      <div className="flex items-start gap-3">
        <Image
          src="/logo.png"
          alt="Accomplish AI"
          width={40}
          height={40}
          className="size-10 rounded-xl border border-[#E6DFD3] bg-[#F7F4EE] p-1 object-contain shrink-0"
        />
        <div className="min-w-0 flex-1 space-y-1">
          <div className="flex items-start justify-between gap-2">
            <div>
              <p className="text-xs font-semibold text-[#1F1B16]">Install Accomplish AI</p>
              <p className="text-[11px] text-[#5E554A] leading-snug">
                {iosGuide
                  ? "Add Accomplish AI to your home screen for full-screen app access."
                  : "Install as a real standalone app on your phone for quick OJT logging."}
              </p>
            </div>
            <button
              type="button"
              onClick={handleDismiss}
              aria-label="Dismiss install prompt"
              className="rounded-md p-1 text-[#7B7266] hover:bg-[#EFE9DF] hover:text-[#1F1B16] cursor-pointer shrink-0"
            >
              <X className="size-3.5" />
            </button>
          </div>

          {iosGuide ? (
            <div className="flex items-center gap-1.5 rounded-lg border border-[#E6DFD3] bg-[#F7F4EE] px-2.5 py-1.5 text-[11px] text-[#1F1B16]">
              <Share className="size-3.5 text-[#1D4ED8] shrink-0" />
              <span>
                Tap <strong>Share</strong> in Safari, then choose <strong>Add to Home Screen</strong>.
              </span>
            </div>
          ) : (
            <div className="flex items-center gap-2 pt-1">
              <Button
                type="button"
                size="sm"
                variant="accent"
                disabled={!deferredPrompt || installing}
                onClick={() => void handleInstallClick()}
                className="h-8 px-3 text-xs"
              >
                <Download className="size-3.5" />
                <span>{installing ? "Installing…" : "Install App"}</span>
              </Button>
              <Button
                type="button"
                size="sm"
                variant="ghost"
                onClick={handleDismiss}
                className="h-8 px-2.5 text-xs text-[#5E554A]"
              >
                Not now
              </Button>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
