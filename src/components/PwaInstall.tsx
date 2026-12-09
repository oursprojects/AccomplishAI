"use client";

import { createContext, useContext, useEffect, useRef, useState, useSyncExternalStore, type ReactNode } from "react";
import { AppIcon } from "@/components/icons/AppIcon";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { toast } from "@/components/ui/toast";

interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: "accepted" | "dismissed" }>;
}

const InstallContext = createContext<{ install: () => void; installing: boolean; installed: boolean } | null>(null);
const standaloneQuery = "(display-mode: standalone)";

function subscribeToDisplayMode(onChange: () => void) {
  const displayMode = window.matchMedia(standaloneQuery);
  displayMode.addEventListener("change", onChange);
  return () => displayMode.removeEventListener("change", onChange);
}

function isStandalone() {
  return window.matchMedia(standaloneQuery).matches || (navigator as Navigator & { standalone?: boolean }).standalone === true;
}

function installationInstructions() {
  if (!window.isSecureContext) {
    return "Open Accomplish AI at its HTTPS address to install it from your browser.";
  }
  if (/iPad|iPhone|iPod/.test(navigator.userAgent) ||
      (/Macintosh/.test(navigator.userAgent) && navigator.maxTouchPoints > 1)) {
    return "Open this page in Safari, tap Share, then choose Add to Home Screen.";
  }
  if (/Android/.test(navigator.userAgent)) {
    return "Open the Chrome menu and choose Install app or Add to Home screen.";
  }
  if (/Macintosh.*Safari/.test(navigator.userAgent) && !/Chrome|Chromium|Edg/.test(navigator.userAgent)) {
    return "In Safari, open the File menu and choose Add to Dock.";
  }
  return "Look for an install icon in the address bar or an Install app option in the browser menu. Try Chrome or Edge if your browser doesn’t offer installation.";
}

export function PwaInstallProvider({ children }: { children: ReactNode }) {
  const prompt = useRef<BeforeInstallPromptEvent | null>(null);
  const standalone = useSyncExternalStore(subscribeToDisplayMode, isStandalone, () => false);
  const [installed, setInstalled] = useState(false);
  const [installing, setInstalling] = useState(false);
  const [guide, setGuide] = useState<string | null>(null);

  useEffect(() => {
    const onPrompt = (event: Event) => {
      event.preventDefault();
      prompt.current = event as BeforeInstallPromptEvent;
    };
    const onInstalled = () => {
      prompt.current = null;
      setInstalled(true);
      setGuide(null);
      toast.success("Accomplish AI is installed. Open it directly from your device.");
    };

    window.addEventListener("beforeinstallprompt", onPrompt);
    window.addEventListener("appinstalled", onInstalled);
    if ("serviceWorker" in navigator && window.isSecureContext) {
      void navigator.serviceWorker.register("/sw.js", { scope: "/" }).catch(() => {});
    }
    return () => {
      window.removeEventListener("beforeinstallprompt", onPrompt);
      window.removeEventListener("appinstalled", onInstalled);
    };
  }, []);

  async function install() {
    if (installing || standalone || installed) return;
    const event = prompt.current;
    if (!event) {
      setGuide(installationInstructions());
      return;
    }

    prompt.current = null;
    setInstalling(true);
    try {
      // Prompt directly from the click so the browser retains the user gesture.
      await event.prompt();
      const choice = await event.userChoice;
      if (choice.outcome === "accepted") setInstalled(true);
    } catch {
      setGuide(installationInstructions());
    } finally {
      setInstalling(false);
    }
  }

  return (
    <InstallContext.Provider value={{ install: () => void install(), installing, installed: standalone || installed }}>
      {children}
      <Dialog open={guide !== null} onOpenChange={(open) => { if (!open) setGuide(null); }}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Install Accomplish AI</DialogTitle>
            <DialogDescription>{guide}</DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button type="button" onClick={() => setGuide(null)}>Done</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </InstallContext.Provider>
  );
}

export function PwaInstallButton({ className }: { className?: string }) {
  const context = useContext(InstallContext);
  if (!context || context.installed) return null;
  return (
    <Button type="button" variant="ghost" className={className} disabled={context.installing} onClick={context.install}>
      <AppIcon name="download" className="size-4" />
      {context.installing ? "Opening install prompt…" : "Install app"}
    </Button>
  );
}
