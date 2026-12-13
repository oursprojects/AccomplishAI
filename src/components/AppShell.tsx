"use client";

import { useEffect, useState, useSyncExternalStore, useTransition } from "react";
import Image from "next/image";
import dynamic from "next/dynamic";
import Link, { useLinkStatus } from "next/link";
import { usePathname, useRouter } from "next/navigation";
import {
  Loader2,
  Menu,
  PanelLeftClose,
  PanelLeftOpen,
  X,
} from "@/components/icons/UiIcons";
import { useClerk } from "@clerk/nextjs";
import type { QuotaStatus } from "@/lib/admin";
import { AppIcon, type AppIconName } from "@/components/icons/AppIcon";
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
import { toast } from "@/components/ui/toast";

const WorkspaceTools = dynamic(() => import("./WorkspaceTools").then(m => m.WorkspaceTools), {
  loading: () => <p role="status">Opening tools…</p>,
});

const GlobalAssistantDrawer = dynamic(
  () => import("@/components/GlobalAssistantDrawer").then((module) => module.GlobalAssistantDrawer),
  { ssr: false },
);

interface NavItem {
  href: string;
  label: string;
  iconName: AppIconName;
  matchPrefix?: string;
}

const BASE_NAV: NavItem[] = [
  { href: "/dashboard", label: "Dashboard", iconName: "analytics" },
  { href: "/", label: "My Reports", iconName: "document", matchPrefix: "/reports" },
  { href: "/ilearn", label: "iLearn", iconName: "checklist" },
  { href: "/template", label: "Template", iconName: "template" },
  { href: "/profile", label: "Profile", iconName: "profile" },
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
      className="inline-flex items-center gap-1.5 font-mono text-xs text-secondary-ink tabular-nums"
      title="Current local date and time"
    >
      <AppIcon name="clock" className="size-3.5 text-muted-ink" />
      <span>{text}</span>
    </span>
  );
}

function NavPendingSpinner() {
  const { pending } = useLinkStatus();
  if (!pending) return null;
  return <Loader2 className="ml-auto size-3.5 animate-spin text-secondary-ink shrink-0" />;
}

function AllowancePill({ quota }: { quota?: QuotaStatus }) {
  if (!quota || quota.isAdmin) return null;

  if (quota.personalGroq && !quota.isBlocked) {
    return (
      <Link href="/profile" aria-label="Personal Groq usage and settings">
        <Badge variant="success" className="py-1">Personal Groq</Badge>
      </Link>
    );
  }

  const variant = quota.isBlocked || quota.remaining === 0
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
      {quota.isBlocked ? (
        <span>AI Paused</span>
      ) : (
        <span>
          <strong className="font-medium text-foreground">{quota.remaining}</strong>/{quota.dailyLimit} left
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
  const [toolsOpen, setToolsOpen] = useState(false);
  const [assistantState, setAssistantState] = useState<"unopened" | "open" | "closed">("unopened");
  const globalAiOpen = assistantState === "open";
  function setGlobalAiOpen(open: boolean) {
    setAssistantState(open ? "open" : "closed");
  }
  const [signOutModalOpen, setSignOutModalOpen] = useState(false);
  const [signingOut, setSigningOut] = useState(false);
  const [creatingReport, setCreatingReport] = useState(false);
  const [isNavTransition, startNavTransition] = useTransition();
  const isShellBusy = creatingReport || isNavTransition || signingOut;

  useEffect(() => {
    if (!mobileOpen) return;
    const wideViewport = window.matchMedia("(min-width: 64rem)");
    const closeAtDesktop = () => {
      if (wideViewport.matches) setMobileOpen(false);
    };
    wideViewport.addEventListener("change", closeAtDesktop);
    return () => wideViewport.removeEventListener("change", closeAtDesktop);
  }, [mobileOpen]);

  useEffect(() => {
    const onShortcut = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setAssistantState((prev) => prev === "open" ? "closed" : "open");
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
    } finally {
      setCreatingReport(false);
    }
  }

  const currentLabel =
    navItems.find((i) => isNavActive(i))?.label ?? "Accomplish AI";

  return (
    <div className="relative min-h-dvh flex flex-col lg:flex-row bg-canvas text-foreground overflow-x-clip">
      <a
        href="#main-content"
        className="sr-only focus:not-sr-only focus:fixed focus:top-3 focus:left-3 focus:z-50 rounded-lg bg-foreground px-3 py-2 text-xs font-medium text-canvas shadow-lg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand"
      >
        Skip to main content
      </a>

      {/* Top progress bar during imperative route transitions */}
      {(creatingReport || isNavTransition) && (
        <div
          role="progressbar"
          aria-label="Loading page"
          className="fixed top-0 left-0 right-0 z-50 h-0.5 bg-brand-line overflow-hidden"
        >
          <div className="archival-progress-bar h-full w-1/3 bg-brand" />
        </div>
      )}

      {/* Mobile top bar */}
      <header className="lg:hidden sticky top-0 z-30 flex items-center justify-between gap-2 border-b border-line bg-surface px-3 h-16">
        <div className="flex items-center gap-2 min-w-0">
          <button
            type="button"
            onClick={() => setMobileOpen(true)}
            aria-label="Open navigation menu"
            aria-haspopup="dialog"
            aria-expanded={mobileOpen}
            className="flex size-11 shrink-0 items-center justify-center rounded-lg border border-control bg-white text-foreground hover:bg-inset focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand/40 cursor-pointer"
          >
            <Menu className="size-4" />
          </button>
          <Link
            href="/"
            className="flex items-center gap-2 min-w-0 rounded-lg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand/40"
          >
            <Image
              src="/logo.png"
              alt="Accomplish AI"
              width={32}
              height={32}
              className="size-8 rounded-ui object-contain shrink-0"
            />
            <span className="text-sm font-medium tracking-tight truncate">{pathname.startsWith("/reports/") ? "Editor" : "Accomplish AI"}</span>
          </Link>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <div className="hidden md:inline-flex">
            <HeaderClock compact />
          </div>
          <div className="hidden min-[560px]:block"><AllowancePill quota={quota} /></div>
          <Button type="button" variant="ghost" size="icon" className="size-11" onClick={() => setToolsOpen(true)}
            aria-label="Workspace tools" aria-haspopup="dialog"><AppIcon name="tools" className="size-5" /></Button>
          <Button
            type="button"
            variant="outline"
            size="icon"
            onClick={() => setGlobalAiOpen(true)}
            aria-label="Open AI assistant"
            aria-haspopup="dialog"
            aria-keyshortcuts="Control+K Meta+K"
            title="AI assistant"
            className="size-11 sm:size-10"
          >
            <AppIcon name="assistant" />
          </Button>
        </div>
      </header>

      {!pathname.startsWith("/reports/") && (
        <nav aria-label="Workspace shortcuts" className="flex items-stretch overflow-x-auto border-b border-line bg-surface px-1 lg:hidden">
          {navItems.map((item) => (
            <Link key={item.href} href={item.href} aria-current={isNavActive(item) ? "page" : undefined}
              className="flex min-h-14 min-w-[3.5rem] flex-1 flex-col items-center justify-center gap-1 border-b-2 border-transparent px-0.5 text-center text-[11px] font-semibold text-secondary-ink aria-[current=page]:border-brand aria-[current=page]:text-brand sm:flex-row sm:gap-2 sm:text-sm">
              <AppIcon name={item.iconName} />
              {item.href === "/" ? "Reports" : item.href === "/dashboard" ? "Overview" : item.label}
            </Link>
          ))}
        </nav>
      )}

      <Dialog open={mobileOpen} onOpenChange={setMobileOpen} placement="start">
        <DialogContent label="Workspace navigation" className="flex h-dvh max-h-dvh w-[min(21rem,calc(100%_-_1.5rem))] flex-col justify-between gap-8 rounded-none border-y-0 border-l-0 bg-surface p-4">
            <div className="space-y-4">
              <div className="flex items-center justify-between">
                <Link
                  href="/"
                  onClick={() => setMobileOpen(false)}
                  className="flex items-center gap-2.5 rounded-lg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand/40"
                >
                  <Image
                    src="/logo.png"
                    alt="Accomplish AI"
                    width={36}
                    height={36}
                    className="size-9 rounded-ui object-contain shrink-0"
                  />
                  <div>
                    <span className="block font-heading text-lg font-semibold leading-none text-foreground">Accomplish AI</span>
                    <span className="mt-1 block text-xs text-muted-ink">Weekly Report Workspace</span>
                  </div>
                </Link>
                <button
                  type="button"
                  onClick={() => setMobileOpen(false)}
                  aria-label="Close menu"
                  className="flex size-10 items-center justify-center rounded-lg text-secondary-ink hover:bg-hover-surface hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand/40 cursor-pointer"
                >
                  <X className="size-4" />
                </button>
              </div>

              <Button
                type="button"
                variant="accent"
                disabled={isShellBusy || (quota ? !quota.canCreateReport : false)}
                onClick={() => void handleCreateReport()}
                className="self-start"
              >
                {creatingReport || isNavTransition ? (
                  <Loader2 className="size-4 animate-spin" />
                ) : (
                  <AppIcon name="add-file" className="size-4" />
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
                      className="workspace-nav-link flex min-h-11 items-center gap-2.5 px-3 text-sm font-medium"
                    >
                      <AppIcon name={item.iconName} className="size-4.5" />
                      <span className="flex-1">{item.label}</span>
                      <NavPendingSpinner />
                    </Link>
                  );
                })}
              </nav>
            </div>

            <div className="border-t border-line pt-3 space-y-2.5">
              <div className="min-w-0 px-1 py-2">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-medium text-foreground truncate">{userEmail}</span>
                  {isAdmin && (
                    <span className="font-mono text-xs text-brand-strong shrink-0">Admin</span>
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
                className="self-start"
              >
                <AppIcon name="logout" className="size-4" />
                <span>{signingOut ? "Signing out…" : "Sign out"}</span>
              </Button>
              <div className="flex flex-col items-center gap-1 pt-0.5 text-center text-xs text-muted-ink">
                <span>Created by Mike Ryno Santiago — DNX Intern</span>
                <a
                  href="https://www.facebook.com/Itsmike.santiago/"
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1 rounded-full border border-control bg-white px-2.5 py-0.5 text-[11px] font-medium text-foreground hover:bg-canvas transition-colors"
                >
                  <AppIcon name="external-link" className="size-3.5" />
                  <span>Facebook</span>
                </a>
              </div>
            </div>
        </DialogContent>
      </Dialog>

      {/* Desktop sticky sidebar */}
      <aside
        aria-label="Sidebar navigation"
        className={`z-20 hidden lg:flex sticky top-0 h-dvh overflow-y-auto shrink-0 flex-col justify-between gap-6 border-r border-line bg-surface ${collapsed ? "w-[72px] p-3" : "w-60 p-4"
          }`}
      >
        <div className="space-y-4">
          <div className={`flex items-center ${collapsed ? "justify-center" : "justify-between px-0.5"}`}>
            {!collapsed && (
              <Link
                href="/"
                className="flex items-center gap-2.5 min-w-0 rounded-lg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand/40"
              >
                <Image
                  src="/logo.png"
                  alt="Accomplish AI"
                  width={36}
                  height={36}
                  className="size-9 shrink-0 rounded-ui object-contain"
                />
                <div className="min-w-0">
                  <span className="block font-heading text-lg font-semibold leading-none tracking-tight text-foreground truncate">
                    Accomplish AI
                  </span>
                  <span className="mt-1 block text-xs text-muted-ink truncate">Weekly Report</span>
                </div>
              </Link>
            )}
            <button
              type="button"
              onClick={() => setCollapsed((c) => !c)}
              title={collapsed ? "Expand sidebar" : "Collapse sidebar"}
              aria-label={collapsed ? "Expand sidebar" : "Collapse sidebar"}
              className="flex size-8 items-center justify-center rounded-lg text-secondary-ink hover:bg-hover-surface hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand/40 transition-colors cursor-pointer"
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
            aria-label={collapsed ? "New report" : undefined}
            className={collapsed ? "size-11 px-0" : "max-w-full"}
          >
            {creatingReport || isNavTransition ? (
              <Loader2 className="size-4 animate-spin shrink-0" />
            ) : (
              <AppIcon name="add-file" className="size-4" />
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
                  aria-label={collapsed ? item.label : undefined}
                  title={collapsed ? item.label : undefined}
                  className={`workspace-nav-link flex min-h-11 items-center text-sm font-medium ${collapsed ? "justify-center px-2" : "gap-2.5 px-3"}`}
                >
                  <AppIcon name={item.iconName} className="size-4.5" />
                  {!collapsed && <span className="flex-1 truncate">{item.label}</span>}
                  {!collapsed && <NavPendingSpinner />}
                </Link>
              );
            })}
          </nav>
        </div>

        <div className="pt-3 space-y-2">
          <Separator />
          {!collapsed && (
            <div className="min-w-0 px-1 py-2">
              <div className="flex items-center justify-between gap-1.5">
                <span className="text-xs font-medium text-foreground truncate">{userEmail}</span>
                {isAdmin && (
                  <span className="font-mono text-xs text-brand-strong shrink-0">Admin</span>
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
            className={collapsed ? "size-11 px-0" : undefined}
          >
            <AppIcon name="logout" className="size-4" />
            {!collapsed && <span>{signingOut ? "Signing out…" : "Sign out"}</span>}
          </Button>

          {!collapsed && (
            <div className="flex flex-col items-center gap-1 pt-1 text-center text-xs leading-snug text-muted-ink">
              <span>Mike Ryno Santiago · DNX Intern</span>
              <a
                href="https://www.facebook.com/Itsmike.santiago/"
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1 rounded-full border border-control bg-white px-2.5 py-0.5 text-[11px] font-medium text-foreground hover:bg-canvas transition-colors"
              >
                <AppIcon name="external-link" className="size-3.5" />
                <span>Facebook</span>
              </a>
            </div>
          )}
        </div>
      </aside>

      {/* Main workspace canvas */}
      <div className="relative z-10 flex-1 min-w-0 flex flex-col">
        <header className="hidden lg:flex sticky top-0 z-20 h-14 items-center justify-between border-b border-line bg-surface px-[var(--page-inline)]">
          <div className="flex items-center gap-3">
            <span className="text-sm font-medium text-foreground">{currentLabel}</span>
            {quota && !quota.isAdmin && (
              <span className="font-mono text-xs text-muted-ink tabular-nums">
                {quota.reportsCount}
                {quota.maxReports === null ? " reports" : `/${quota.maxReports} reports`}
              </span>
            )}
          </div>
          <div className="flex items-center gap-2 xl:gap-3">
            <div className="hidden xl:block"><HeaderClock /></div>
            <AllowancePill quota={quota} />
            <Button type="button" variant="ghost" size="sm" onClick={() => setToolsOpen(true)} aria-haspopup="dialog">
              <AppIcon name="tools" /> Tools
            </Button>
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => setGlobalAiOpen(true)}
              aria-haspopup="dialog"
              aria-keyshortcuts="Control+K Meta+K"
            >
              <AppIcon name="assistant" />
              AI assistant
            </Button>
          </div>
        </header>

        <main
          id="main-content"
          tabIndex={-1}
          className="flex-1 min-w-0 px-[var(--page-inline)] pt-5 sm:pt-8 pb-[max(2rem,env(safe-area-inset-bottom))] focus:outline-none"
        >
          <div key={pathname} className="route-arrival mx-auto w-full max-w-[1360px]">
            {children}
          </div>
        </main>
      </div>

      <Dialog open={toolsOpen} onOpenChange={setToolsOpen}>
        <DialogContent label="Workspace tools" className="interface-enter relative max-w-lg p-4 sm:p-6">
          <Button variant="ghost" size="icon" className="absolute right-2 top-2 size-11" aria-label="Close tools" onClick={() => setToolsOpen(false)}>
            <AppIcon name="cancel" />
          </Button>
          <WorkspaceTools />
        </DialogContent>
      </Dialog>

      {assistantState !== "unopened" && <GlobalAssistantDrawer
        open={globalAiOpen}
        onOpenChange={setGlobalAiOpen}
        userEmail={userEmail}
        quota={quota}
      />}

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
                <span className="flex size-9 shrink-0 items-center justify-center rounded-lg bg-inset text-secondary-ink border border-line">
                  <AppIcon name="logout" className="size-4" />
                </span>
                <div>
                  <DialogTitle>Sign out</DialogTitle>
                  <DialogDescription>
                    Signed in as <strong className="font-medium text-foreground">{userEmail}</strong>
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
              {signingOut ? <Loader2 className="size-4 animate-spin" /> : <AppIcon name="logout" className="size-4" />}
              <span>{signingOut ? "Signing out…" : "Confirm sign out"}</span>
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
