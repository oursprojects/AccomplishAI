"use client";

import { useEffect, useState } from "react";
import Image from "next/image";
import { Share } from "lucide-react";
import { AppIcon } from "@/components/icons/AppIcon";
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
  return /iPad|iPhone|iPod/.test(navigator.userAgent) ||
    (/Macintosh/.test(navigator.userAgent) && navigator.maxTouchPoints > 1);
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

    let dismissedUntil = 0;
    try {
      dismissedUntil = Number(window.localStorage.getItem(DISMISS_KEY) || "0");
    } catch {
      // Storage can be unavailable in private browsing.
    }
    if (dismissedUntil > Date.now()) return;

    const iosTimer = isIosMobile() ? window.setTimeout(() => {
      setIosGuide(true);
      setVisible(true);
    }, 900) : null;
    const onBeforeInstall = (e: Event) => {
      if (iosTimer !== null) window.clearTimeout(iosTimer);
      e.preventDefault();
      setDeferredPrompt(e as BeforeInstallPromptEvent);
      setIosGuide(false);
      setVisible(true);
    };

    const onAppInstalled = () => {
      if (iosTimer !== null) window.clearTimeout(iosTimer);
      setDeferredPrompt(null);
      setVisible(false);
    };

    window.addEventListener("beforeinstallprompt", onBeforeInstall);
    window.addEventListener("appinstalled", onAppInstalled);

    return () => {
      if (iosTimer !== null) window.clearTimeout(iosTimer);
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
      await deferredPrompt.userChoice;
      setVisible(false);
    } catch {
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
      className="workspace-surface fixed inset-x-3 bottom-[max(0.75rem,env(safe-area-inset-bottom))] z-40 mx-auto max-w-sm p-4 shadow-dialog sm:left-auto sm:right-5"
    >
      <div className="grid grid-cols-[auto_minmax(0,1fr)_auto] items-start gap-3">
        <Image
          src="/logo.png"
          alt=""
          width={36}
          height={36}
          className="size-9 object-contain"
        />
        <div className="space-y-1">
          <p className="text-base font-semibold text-foreground">Install Accomplish AI</p>
          {!iosGuide && deferredPrompt && (
            <p className="text-sm text-secondary-ink">Open your reports directly from your device.</p>
          )}
        </div>
        <button
          type="button"
          onClick={handleDismiss}
          aria-label="Dismiss install prompt"
          className="-mr-2 -mt-2 grid size-11 place-items-center rounded-ui text-secondary-ink hover:bg-inset cursor-pointer"
        >
          <AppIcon name="cancel" />
        </button>

        <div className="col-span-full">
          {iosGuide ? (
            <div className="flex items-start gap-2 rounded-ui bg-canvas px-3 py-2 text-sm text-foreground">
              <Share className="mt-0.5 size-4.5 text-brand shrink-0" strokeWidth={1.8} aria-hidden="true" />
              <span>
                In Safari, tap <strong>Share</strong> and choose <strong>Add to Home Screen</strong>.
              </span>
            </div>
          ) : !deferredPrompt ? (
            <p className="text-sm text-secondary-ink" role="status">Use your browser’s install option to add Accomplish AI.</p>
          ) : (
            <Button
              type="button"
              variant="accent"
              disabled={installing}
              onClick={() => void handleInstallClick()}
              className="min-h-11"
            >
              <AppIcon name="download" />
              <span>{installing ? "Opening install prompt…" : "Install app"}</span>
            </Button>
          )}
        </div>
      </div>
    </div>
  );
}
