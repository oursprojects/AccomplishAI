"use client";

import { useEffect, useState, useSyncExternalStore, useTransition } from "react";
import Image from "next/image";
import Link, { useLinkStatus } from "next/link";
import { usePathname, useRouter } from "next/navigation";
import {
  Loader2,
  Menu,
  PanelLeftClose,
  PanelLeftOpen,
  X,
} from "lucide-react";
import { useClerk } from "@clerk/nextjs";
import type { QuotaStatus } from "@/lib/admin";
import { QuotaGaugeIcon } from "@/components/icons/AccomplishIcons";
import { Icons8Icon, type Icons8IconName } from "@/components/icons/Icons8Icon";
import { GlobalAssistantDrawer } from "@/components/GlobalAssistantDrawer";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Separator } from "@/components/ui/separator";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { toast } from "@/components/ui/toast";

interface NavItem {
  href: string;
  label: string;
  iconName: Icons8IconName;
  matchPrefix?: string;
}

const BASE_NAV: NavItem[] = [
  { href: "/dashboard", label: "Dashboard", iconName: "analytics" },
  { href: "/", label: "My Reports", iconName: "document", matchPrefix: "/reports" },
  { href: "/template", label: "Template", iconName: "template" },
  { href: "/profile", label: "Profile", iconName: "user" },
];

function formatClockSnapshot(compact: boolean): string {
  const now = new Date();
  const datePart = now.toLocaleDateString("en-US", {
    ...(compact ? {} : { weekday: "short", year: "numeric" }),
    month: "short",
    day: "numeric",
  });
  const timePart = now.toLocaleTimeString("en-US", {
    hour: "numeric",
    minute: "2-digit",
  });
  return `${datePart} · ${timePart}`;
}

let cachedFullClock = "";
let cachedCompactClock = "";
const clockListeners = new Set<() => void>();
let clockTimer: number | null = null;

function refreshClockCache() {
  cachedFullClock = formatClockSnapshot(false);
  cachedCompactClock = formatClockSnapshot(true);
}

function subscribeClock(listener: () => void) {
  if (typeof window === "undefined") return () => { };
  refreshClockCache();
  clockListeners.add(listener);
  if (clockTimer === null) {
    clockTimer = window.setInterval(() => {
      const prevFull = cachedFullClock;
      refreshClockCache();
      if (cachedFullClock !== prevFull) {
        clockListeners.forEach((fn) => fn());
      }
    }, 1000);
  }
  return () => {
    clockListeners.delete(listener);
    if (clockListeners.size === 0 && clockTimer !== null) {
      window.clearInterval(clockTimer);
      clockTimer = null;
    }
  };
}

function getFullClockSnapshot() {
  if (!cachedFullClock && typeof window !== "undefined") refreshClockCache();
  return cachedFullClock;
}

function getCompactClockSnapshot() {
  if (!cachedCompactClock && typeof window !== "undefined") refreshClockCache();
  return cachedCompactClock;
}

function HeaderClock({ compact = false }: { compact?: boolean }) {
  const text = useSyncExternalStore(
    subscribeClock,
    compact ? getCompactClockSnapshot : getFullClockSnapshot,
    () => "",
  );
  if (!text) return null;
  return (
    <span
      className="inline-flex items-center gap-1.5 font-mono text-xs text-[#5E554A] tabular-nums"
      title="Current local date and time"
    >
      <Icons8Icon name="clock" className="size-3.5 text-[#7B7266]" />
      <span>{text}</span>
    </span>
  );
}

function NavPendingSpinner() {
  const { pending } = useLinkStatus();
  if (!pending) return null;
  return <Loader2 className="ml-auto size-3.5 animate-spin text-[#5E554A] shrink-0" />;
}

function AllowancePill({ quota }: { quota?: QuotaStatus }) {
  if (!quota) return null;

  const variant = quota.isAdmin
    ? "default"
    : quota.isBlocked || quota.remaining === 0
      ? "destructive"
      : quota.remaining <= 3
        ? "warning"
        : "outline";

  return (
    <Badge
      variant={variant}
      title="Remaining AI prompts today (resets 12:00 AM Manila time)"
      className="py-1"
    >
      <QuotaGaugeIcon className="size-3.5 text-[#5E554A] shrink-0" />
      {quota.isAdmin ? (
        <span>Admin · Unlimited</span>
      ) : quota.isBlocked ? (
        <span>AI Paused</span>
      ) : (
        <span>
          <strong className="font-medium text-[#1F1B16]">{quota.remaining}</strong>/{quota.dailyLimit} left
        </span>
      )}
    </Badge>
  );
}

export function AppShell({
  userEmail,
  quota,
  children,
}: {
  userEmail: string;
  quota?: QuotaStatus;
  children: React.ReactNode;
}) {
  const pathname = usePathname();
  const router = useRouter();
  const { signOut } = useClerk();
  const isAdmin = quota?.isAdmin ?? false;
  const navItems: NavItem[] = isAdmin
    ? [...BASE_NAV, { href: "/admin", label: "Admin", iconName: "shield" }]
    : BASE_NAV;

  const [collapsed, setCollapsed] = useState(false);
  const [mobileOpen, setMobileOpen] = useState(false);
  const [globalAiOpen, setGlobalAiOpen] = useState(false);
  const [signOutModalOpen, setSignOutModalOpen] = useState(false);
  const [signingOut, setSigningOut] = useState(false);
  const [creatingReport, setCreatingReport] = useState(false);
  const [isNavTransition, startNavTransition] = useTransition();
  const isShellBusy = creatingReport || isNavTransition || signingOut;

  useEffect(() => {
    if (!mobileOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") setMobileOpen(false);
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [mobileOpen]);

  useEffect(() => {
    const onShortcut = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setGlobalAiOpen((prev) => !prev);
      }
    };
    window.addEventListener("keydown", onShortcut);
    return () => window.removeEventListener("keydown", onShortcut);
  }, []);

  function isNavActive(item: NavItem): boolean {
    if (pathname === item.href) return true;
    if (item.matchPrefix && pathname.startsWith(item.matchPrefix)) return true;
    return false;
  }

  async function handleSignOut() {
    if (signingOut) return;
    setSigningOut(true);
    try {
      await signOut({ redirectUrl: "/login" });
    } finally {
      setSigningOut(false);
    }
  }

  async function handleCreateReport() {
    if (creatingReport) return;
    setCreatingReport(true);
    try {
      const res = await fetch("/api/reports", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({}),
      });
      const json = (await res.json()) as {
        report?: { id: string };
        error?: string;
        existingReportId?: string;
      };
      if (res.status === 409 && json.existingReportId) {
        setMobileOpen(false);
        startNavTransition(() => {
          router.push(`/reports/${json.existingReportId}`);
        });
        return;
      }
      if (!res.ok || !json.report) {
        throw new Error(json.error ?? "Could not create a new report.");
      }
      setMobileOpen(false);
      startNavTransition(() => {
        router.push(`/reports/${json.report!.id}`);
      });
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Could not create report.");
      setCreatingReport(false);
    }
  }

  const currentLabel =
    navItems.find((i) => isNavActive(i))?.label ?? "Accomplish AI";

  return (
    <div className="relative min-h-dvh flex flex-col md:flex-row bg-[#F7F4EE] text-[#1F1B16] overflow-x-clip">
      <a
        href="#main-content"
        className="sr-only focus:not-sr-only focus:fixed focus:top-3 focus:left-3 focus:z-50 rounded-lg bg-[#1F1B16] px-3 py-2 text-xs font-medium text-[#F7F4EE] shadow-lg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#1D4ED8]"
      >
        Skip to main content
      </a>

      {/* Top progress bar during imperative route transitions */}
      {(creatingReport || isNavTransition) && (
        <div
          role="progressbar"
          aria-label="Loading page"
          className="fixed top-0 left-0 right-0 z-50 h-0.5 bg-[#EFE9DF] overflow-hidden"
        >
          <div className="h-full w-1/2 bg-[#1D4ED8] transition-transform duration-300 ease-[cubic-bezier(0.22,1,0.36,1)]" />
        </div>
      )}

      {/* Mobile top bar */}
      <header className="md:hidden sticky top-0 z-30 flex items-center justify-between gap-2 border-b border-[#E6DFD3] bg-[#F7F4EE]/95 px-4 py-2.5">
        <div className="flex items-center gap-2 min-w-0">
          <button
            type="button"
            onClick={() => setMobileOpen(true)}
            aria-label="Open navigation menu"
            className="flex size-10 shrink-0 items-center justify-center rounded-lg border border-[#D9D2C5] bg-white text-[#1F1B16] hover:bg-[#EFE9DF] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#1D4ED8]/40 cursor-pointer"
          >
            <Menu className="size-4" />
          </button>
          <Link
            href="/"
            className="flex items-center gap-2 min-w-0 rounded-lg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#1D4ED8]/40"
          >
            <Image
              src="/logo.png"
              alt="Accomplish AI"
              width={32}
              height={32}
              className="size-8 rounded-lg object-contain shrink-0"
            />
            <span className="text-sm font-medium tracking-tight truncate">{currentLabel}</span>
          </Link>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <div className="hidden sm:inline-flex">
            <HeaderClock compact />
          </div>
          <AllowancePill quota={quota} />
          <Button
            type="button"
            variant="outline"
            size="icon"
            disabled={signingOut}
            onClick={() => setSignOutModalOpen(true)}
            title="Sign out"
            aria-label="Sign out"
            className="size-10 sm:size-8"
          >
            <Icons8Icon name="logout" className="size-4" />
          </Button>
        </div>
      </header>

      {/* Mobile slide-over drawer */}
      {mobileOpen && (
        <div className="md:hidden fixed inset-0 z-50 flex">
          <div
            aria-hidden="true"
            className="fixed inset-0 bg-[#1F1B16]/40"
            onClick={() => setMobileOpen(false)}
          />
          <aside
            role="dialog"
            aria-modal="true"
            aria-label="Workspace navigation"
            className="relative z-10 flex w-72 max-w-[82vw] flex-col justify-between border-r border-[#E6DFD3] bg-[#EFE9DF] p-4 shadow-[0_8px_24px_rgba(31,27,22,0.08)]"
          >
            <div className="space-y-4">
              <div className="flex items-center justify-between">
                <Link
                  href="/"
                  onClick={() => setMobileOpen(false)}
                  className="flex items-center gap-2.5 rounded-lg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#1D4ED8]/40"
                >
                  <Image
                    src="/logo.png"
                    alt="Accomplish AI"
                    width={36}
                    height={36}
                    className="size-9 rounded-lg object-contain shrink-0"
                  />
                  <div>
                    <span className="block text-base font-medium leading-none text-[#1F1B16]">Accomplish AI</span>
                    <span className="mt-1 block text-xs text-[#7B7266]">Weekly Report Workspace</span>
                  </div>
                </Link>
                <button
                  type="button"
                  onClick={() => setMobileOpen(false)}
                  aria-label="Close menu"
                  className="flex size-10 items-center justify-center rounded-lg text-[#5E554A] hover:bg-[#E5DEC9] hover:text-[#1F1B16] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#1D4ED8]/40 cursor-pointer"
                >
                  <X className="size-4" />
                </button>
              </div>

              <Button
                type="button"
                variant="accent"
                disabled={isShellBusy || (quota ? !quota.canCreateReport : false)}
                onClick={() => void handleCreateReport()}
                className="w-full min-h-[44px]"
              >
                {creatingReport || isNavTransition ? (
                  <Loader2 className="size-4 animate-spin" />
                ) : (
                  <span className="inline-flex size-5 items-center justify-center rounded bg-white/95">
                    <Icons8Icon name="add-file" className="size-4" />
                  </span>
                )}
                <span>{creatingReport || isNavTransition ? "Creating…" : "New Report"}</span>
              </Button>

              <nav aria-label="Main navigation" className={`space-y-1 ${isShellBusy ? "pointer-events-none opacity-60" : ""}`}>
                {navItems.map((item) => {
                  const active = isNavActive(item);
                  return (
                    <Link
                      key={item.href}
                      href={item.href}
                      aria-current={active ? "page" : undefined}
                      onClick={() => setMobileOpen(false)}
                      className={`flex min-h-[44px] items-center gap-2.5 rounded-lg px-3 text-sm font-medium transition-[color,background-color,border-color] duration-150 ease-[cubic-bezier(0.22,1,0.36,1)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#1D4ED8]/40 ${active
                        ? "bg-white text-[#1F1B16] border border-[#E6DFD3]"
                        : "text-[#5E554A] hover:bg-[#E5DEC9]/70 hover:text-[#1F1B16]"
                        }`}
                    >
                      <Icons8Icon name={item.iconName} className="size-4.5" />
                      <span className="flex-1">{item.label}</span>
                      {active && <span className="size-1.5 rounded-full bg-[#1D4ED8] shrink-0" />}
                      <NavPendingSpinner />
                    </Link>
                  );
                })}
              </nav>
            </div>

            <div className="border-t border-[#E6DFD3] pt-3 space-y-2.5">
              <div className="rounded-lg bg-white border border-[#E6DFD3] px-3 py-2">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-medium text-[#1F1B16] truncate">{userEmail}</span>
                  {isAdmin && (
                    <span className="font-mono text-xs text-[#1E40AF] shrink-0">Admin</span>
                  )}
                </div>
              </div>
              <Button
                type="button"
                variant="outline"
                disabled={signingOut}
                onClick={() => {
                  setMobileOpen(false);
                  setSignOutModalOpen(true);
                }}
                className="w-full min-h-[44px]"
              >
                <Icons8Icon name="logout" className="size-4" />
                <span>{signingOut ? "Signing out…" : "Sign out"}</span>
              </Button>
              <div className="flex flex-col items-center gap-1 pt-0.5 text-center text-xs text-[#7B7266]">
                <span>Created by Mike Ryno Santiago — DNX Intern</span>
                <a
                  href="https://www.facebook.com/Itsmike.santiago/"
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1 rounded-full border border-[#D9D2C5] bg-white px-2.5 py-0.5 text-[11px] font-medium text-[#1F1B16] hover:bg-[#F7F4EE] transition-colors"
                >
                  <Icons8Icon name="facebook" className="size-3.5" />
                  <span>Facebook</span>
                </a>
              </div>
            </div>
          </aside>
        </div>
      )}

      {/* Desktop sticky sidebar */}
      <aside
        aria-label="Sidebar navigation"
        className={`relative z-20 hidden md:flex sticky top-0 h-dvh shrink-0 flex-col justify-between border-r border-[#E6DFD3] bg-[#EFE9DF] transition-[width,padding] duration-150 ease-[cubic-bezier(0.22,1,0.36,1)] ${collapsed ? "w-[72px] p-3" : "w-64 p-4"
          }`}
      >
        <div className="space-y-4">
          <div className={`flex items-center ${collapsed ? "justify-center" : "justify-between px-0.5"}`}>
            {!collapsed && (
              <Link
                href="/"
                className="flex items-center gap-2.5 min-w-0 rounded-lg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#1D4ED8]/40"
              >
                <Image
                  src="/logo.png"
                  alt="Accomplish AI"
                  width={36}
                  height={36}
                  className="size-9 shrink-0 rounded-lg object-contain"
                />
                <div className="min-w-0">
                  <span className="block text-base font-medium leading-none tracking-tight text-[#1F1B16] truncate">
                    Accomplish AI
                  </span>
                  <span className="mt-1 block text-xs text-[#7B7266] truncate">Weekly Report</span>
                </div>
              </Link>
            )}
            <button
              type="button"
              onClick={() => setCollapsed((c) => !c)}
              title={collapsed ? "Expand sidebar" : "Collapse sidebar"}
              aria-label={collapsed ? "Expand sidebar" : "Collapse sidebar"}
              className="flex size-8 items-center justify-center rounded-lg text-[#5E554A] hover:bg-[#E5DEC9] hover:text-[#1F1B16] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#1D4ED8]/40 transition-colors cursor-pointer"
            >
              {collapsed ? <PanelLeftOpen className="size-4" /> : <PanelLeftClose className="size-4" />}
            </button>
          </div>

          <Button
            type="button"
            variant="accent"
            disabled={isShellBusy || (quota ? !quota.canCreateReport : false)}
            onClick={() => void handleCreateReport()}
            title="Create a new Weekly Accomplishment Report"
            className={`w-full ${collapsed ? "px-0" : ""}`}
          >
            {creatingReport || isNavTransition ? (
              <Loader2 className="size-4 animate-spin shrink-0" />
            ) : (
              <span className="inline-flex size-5 items-center justify-center rounded bg-white/95 shrink-0">
                <Icons8Icon name="add-file" className="size-4" />
              </span>
            )}
            {!collapsed && <span>{creatingReport || isNavTransition ? "Creating…" : "New Report"}</span>}
          </Button>

          <nav aria-label="Workspace links" className={`space-y-1 ${isShellBusy ? "pointer-events-none opacity-60" : ""}`}>
            {navItems.map((item) => {
              const active = isNavActive(item);
              return (
                <Link
                  key={item.href}
                  href={item.href}
                  aria-current={active ? "page" : undefined}
                  title={collapsed ? item.label : undefined}
                  className={`flex h-9 items-center ${collapsed ? "justify-center px-2" : "gap-2.5 px-3"
                    } rounded-lg text-sm font-medium transition-[color,background-color,border-color] duration-150 ease-[cubic-bezier(0.22,1,0.36,1)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#1D4ED8]/40 ${active
                      ? "bg-white text-[#1F1B16] border border-[#E6DFD3]"
                      : "text-[#5E554A] hover:bg-[#E5DEC9]/70 hover:text-[#1F1B16]"
                    }`}
                >
                  <Icons8Icon name={item.iconName} className="size-4.5" />
                  {!collapsed && <span className="flex-1 truncate">{item.label}</span>}
                  {!collapsed && active && <span className="size-1.5 rounded-full bg-[#1D4ED8] shrink-0" />}
                  {!collapsed && <NavPendingSpinner />}
                </Link>
              );
            })}
          </nav>
        </div>

        <div className="pt-3 space-y-2">
          <Separator />
          {!collapsed && (
            <div className="rounded-lg bg-white border border-[#E6DFD3] px-3 py-2">
              <div className="flex items-center justify-between gap-1.5">
                <span className="text-xs font-medium text-[#1F1B16] truncate">{userEmail}</span>
                {isAdmin && (
                  <span className="font-mono text-xs text-[#1E40AF] shrink-0">Admin</span>
                )}
              </div>
            </div>
          )}

          <Button
            type="button"
            variant="outline"
            disabled={isShellBusy}
            onClick={() => setSignOutModalOpen(true)}
            title="Sign out"
            className="w-full"
          >
            <Icons8Icon name="logout" className="size-4" />
            {!collapsed && <span>{signingOut ? "Signing out…" : "Sign out"}</span>}
          </Button>

          {!collapsed && (
            <div className="flex flex-col items-center gap-1 pt-1 text-center text-xs leading-snug text-[#7B7266]">
              <span>Mike Ryno Santiago · DNX Intern</span>
              <a
                href="https://www.facebook.com/Itsmike.santiago/"
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1 rounded-full border border-[#D9D2C5] bg-white px-2.5 py-0.5 text-[11px] font-medium text-[#1F1B16] hover:bg-[#F7F4EE] transition-colors"
              >
                <Icons8Icon name="facebook" className="size-3.5" />
                <span>Facebook</span>
              </a>
            </div>
          )}
        </div>
      </aside>

      {/* Main workspace canvas */}
      <div className="relative z-10 flex-1 min-w-0 flex flex-col">
        <header className="hidden md:flex sticky top-0 z-20 h-14 items-center justify-between border-b border-[#E6DFD3] bg-[#F7F4EE]/95 px-6">
          <div className="flex items-center gap-3">
            <span className="text-sm font-medium text-[#1F1B16]">{currentLabel}</span>
            {quota && !quota.isAdmin && (
              <span className="font-mono text-xs text-[#7B7266] tabular-nums">
                {quota.reportsCount}
                {quota.maxReports === null ? " reports" : `/${quota.maxReports} reports`}
              </span>
            )}
          </div>
          <div className="flex items-center gap-3">
            <HeaderClock />
            <AllowancePill quota={quota} />
          </div>
        </header>

        <main
          id="main-content"
          tabIndex={-1}
          className="flex-1 min-w-0 px-4 sm:px-6 lg:px-8 py-6 pb-[max(5rem,env(safe-area-inset-bottom))] focus:outline-none"
        >
          <div className="mx-auto w-full max-w-[1440px]">
            {children}
          </div>
        </main>
      </div>

      {/* Persistent Floating AI Chat Launcher */}
      {!globalAiOpen && (
        <Tooltip>
          <TooltipTrigger asChild>
            <button
              type="button"
              onClick={() => setGlobalAiOpen(true)}
              aria-label="Open Overall Accomplish AI"
              className="fixed bottom-[max(1.25rem,env(safe-area-inset-bottom))] right-4 sm:right-6 z-40 inline-flex items-center justify-center gap-2 rounded-xl bg-[#1F1B16] text-[#F7F4EE] size-12 sm:w-auto sm:h-10 sm:pl-2.5 sm:pr-4 shadow-[0_8px_24px_rgba(31,27,22,0.14)] border border-[#352F27] hover:bg-[#352F27] active:scale-[0.98] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#1D4ED8] focus-visible:ring-offset-2 transition-[background-color,transform] duration-150 ease-[cubic-bezier(0.22,1,0.36,1)] cursor-pointer"
            >
              <span className="inline-flex size-6 items-center justify-center rounded-lg bg-[#F7F4EE]">
                <Icons8Icon name="clawd" className="size-4.5" />
              </span>
              <span className="hidden sm:inline text-xs font-medium">Overall AI</span>
              <kbd className="hidden lg:inline-flex items-center rounded border border-white/15 bg-white/10 px-1.5 py-0.5 font-mono text-xs text-[#F7F4EE]/90">
                Ctrl K
              </kbd>
            </button>
          </TooltipTrigger>
          <TooltipContent side="left">Open Overall AI (Ctrl+K)</TooltipContent>
        </Tooltip>
      )}

      <GlobalAssistantDrawer
        open={globalAiOpen}
        onOpenChange={setGlobalAiOpen}
        userEmail={userEmail}
        quota={quota}
      />

      {/* Sign Out Confirmation Modal */}
      <Dialog
        open={signOutModalOpen}
        onOpenChange={(open) => {
          if (!open && !signingOut) setSignOutModalOpen(false);
        }}
      >
        <DialogContent className="max-w-sm">
          <DialogHeader>
            <div className="flex items-start justify-between gap-2">
              <div className="flex items-center gap-2.5">
                <span className="flex size-9 shrink-0 items-center justify-center rounded-lg bg-[#EFE9DF] text-[#5E554A] border border-[#E6DFD3]">
                  <Icons8Icon name="logout" className="size-4" />
                </span>
                <div>
                  <DialogTitle>Sign out</DialogTitle>
                  <DialogDescription>
                    Signed in as <strong className="font-medium text-[#1F1B16]">{userEmail}</strong>
                  </DialogDescription>
                </div>
              </div>
              <Button
                type="button"
                size="icon"
                variant="ghost"
                disabled={signingOut}
                onClick={() => setSignOutModalOpen(false)}
                aria-label="Close sign out dialog"
              >
                <X className="size-4" />
              </Button>
            </div>
          </DialogHeader>

          <DialogFooter>
            <Button
              type="button"
              variant="outline"
              disabled={signingOut}
              onClick={() => setSignOutModalOpen(false)}
            >
              Stay signed in
            </Button>
            <Button
              type="button"
              variant="accent"
              disabled={signingOut}
              onClick={() => void handleSignOut()}
            >
              {signingOut ? <Loader2 className="size-4 animate-spin" /> : <Icons8Icon name="logout" className="size-4" />}
              <span>{signingOut ? "Signing out…" : "Confirm sign out"}</span>
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
