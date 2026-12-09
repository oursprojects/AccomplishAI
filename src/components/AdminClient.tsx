"use client";

import { useState } from "react";
import {
  ChevronDown,
  ChevronUp,
  EyeOff,
  Loader2,
  PauseCircle,
  PlayCircle,
  RotateCcw,
  Save,
  Trash2,
  UserPlus,
  X,
} from "lucide-react";
import { AppIcon } from "@/components/icons/AppIcon";
import {
  ALLOWED_TEXT_MODELS,
  type AdminMember,
  type AiRuntimeSettings,
  type AllowedTextModel,
  type ApiUsageMonitor,
} from "@/lib/admin";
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
import { toast } from "@/components/ui/toast";

export interface PoolSnapshot {
  inFlight: number;
  queued: number;
  models: Array<{
    model: string;
    callsLastMinute: number;
    cooldownRemainingSeconds: number;
  }>;
}

interface AdminClientProps {
  initialAiSettings: AiRuntimeSettings;
  initialMembers: AdminMember[];
  initialUsageMonitor: ApiUsageMonitor;
  initialPoolStatus: PoolSnapshot;
}

const ENDPOINT_LABELS: Record<string, string> = {
  chat_report: "Report Chat (LLM + Tools)",
  generate_report: "Quick Fill / Generate",
  transcribe: "Voice Transcription (STT)",
};

export function AdminClient({
  initialAiSettings,
  initialMembers,
  initialUsageMonitor,
  initialPoolStatus,
}: AdminClientProps) {
  const [aiSettings, setAiSettings] = useState<AiRuntimeSettings>(initialAiSettings);
  const [usageMonitor, setUsageMonitor] = useState<ApiUsageMonitor>(initialUsageMonitor);
  const [poolStatus, setPoolStatus] = useState<PoolSnapshot>(initialPoolStatus);
  const [defaultLimit, setDefaultLimit] = useState(initialAiSettings.defaultDailyLimit);
  const [defaultMaxReports, setDefaultMaxReports] = useState(
    initialAiSettings.defaultMaxReports === null ? "" : String(initialAiSettings.defaultMaxReports),
  );
  const [activeTextModel, setActiveTextModel] = useState<AllowedTextModel>(initialAiSettings.activeTextModel);
  const [maxBulletsPerDay, setMaxBulletsPerDay] = useState(initialAiSettings.maxBulletsPerDay);
  const [maxChatMessages, setMaxChatMessages] = useState(initialAiSettings.maxChatMessages);
  const [globalRpmLimit, setGlobalRpmLimit] = useState(initialAiSettings.globalRpmLimit);

  const [members, setMembers] = useState<AdminMember[]>(initialMembers);
  const [draftLimits, setDraftLimits] = useState<Record<string, string>>(() =>
    Object.fromEntries(initialMembers.map((m) => [m.userId, m.customDailyLimit === null ? "" : String(m.customDailyLimit)])),
  );
  const [draftMaxReports, setDraftMaxReports] = useState<Record<string, string>>(() =>
    Object.fromEntries(initialMembers.map((m) => [m.userId, m.customMaxReports === null ? "" : String(m.customMaxReports)])),
  );

  const [busyId, setBusyId] = useState<string | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [confirmDeleteMember, setConfirmDeleteMember] = useState<AdminMember | null>(null);
  const [savingDefault, setSavingDefault] = useState(false);
  const [savingAi, setSavingAi] = useState(false);
  const [creating, setCreating] = useState(false);
  const [createModalOpen, setCreateModalOpen] = useState(false);
  const [modalError, setModalError] = useState<string | null>(null);
  const [newEmail, setNewEmail] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [showNewPassword, setShowNewPassword] = useState(false);
  const [newLimit, setNewLimit] = useState("");
  const [newMaxReports, setNewMaxReports] = useState("");
  const [showOptionalDefaults, setShowOptionalDefaults] = useState(false);
  const [newNameLastFirst, setNewNameLastFirst] = useState("");
  const [newNameFirstLast, setNewNameFirstLast] = useState("");
  const [newOffice, setNewOffice] = useState("");
  const [newVerifier, setNewVerifier] = useState("");
  const [newDailyHours, setNewDailyHours] = useState("");
  const [newTargetOjtHours, setNewTargetOjtHours] = useState("");
  const [newStartDate, setNewStartDate] = useState("");

  const aiControlsChanged =
    activeTextModel !== aiSettings.activeTextModel ||
    maxBulletsPerDay !== aiSettings.maxBulletsPerDay ||
    maxChatMessages !== aiSettings.maxChatMessages ||
    globalRpmLimit !== aiSettings.globalRpmLimit;

  const normalizedDefaultMaxReports = defaultMaxReports.trim() === "" ? null : Number(defaultMaxReports);
  const defaultsChanged =
    defaultLimit !== aiSettings.defaultDailyLimit || normalizedDefaultMaxReports !== aiSettings.defaultMaxReports;

  function syncResponse(json: {
    aiSettings: AiRuntimeSettings;
    members: AdminMember[];
    usageMonitor?: ApiUsageMonitor;
    poolStatus?: PoolSnapshot;
  }) {
    setAiSettings(json.aiSettings);
    if (json.usageMonitor) setUsageMonitor(json.usageMonitor);
    if (json.poolStatus) setPoolStatus(json.poolStatus);
    setDefaultLimit(json.aiSettings.defaultDailyLimit);
    setDefaultMaxReports(
      json.aiSettings.defaultMaxReports === null ? "" : String(json.aiSettings.defaultMaxReports),
    );
    setActiveTextModel(json.aiSettings.activeTextModel);
    setMaxBulletsPerDay(json.aiSettings.maxBulletsPerDay);
    setMaxChatMessages(json.aiSettings.maxChatMessages);
    setGlobalRpmLimit(json.aiSettings.globalRpmLimit);
    setMembers(json.members);
    setDraftLimits(
      Object.fromEntries(json.members.map((m) => [m.userId, m.customDailyLimit === null ? "" : String(m.customDailyLimit)])),
    );
    setDraftMaxReports(
      Object.fromEntries(json.members.map((m) => [m.userId, m.customMaxReports === null ? "" : String(m.customMaxReports)])),
    );
  }

  function openCreateModal() {
    setModalError(null);
    setCreateModalOpen(true);
  }

  async function handleCreateAccount(e: React.FormEvent) {
    e.preventDefault();
    setModalError(null);
    setCreating(true);
    try {
      const res = await fetch("/api/admin/users", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          email: newEmail.trim(),
          password: newPassword,
          customDailyLimit: newLimit.trim() === "" ? null : Number(newLimit),
          customMaxReports: newMaxReports.trim() === "" ? null : Number(newMaxReports),
          nameLastFirst: newNameLastFirst.trim() || undefined,
          nameFirstLast: newNameFirstLast.trim() || undefined,
          office: newOffice.trim() || undefined,
          defaultVerifier: newVerifier.trim() || undefined,
          defaultDailyHours: newDailyHours.trim() === "" ? undefined : Number(newDailyHours),
          targetOjtHours: newTargetOjtHours.trim() === "" ? undefined : Number(newTargetOjtHours),
          internshipStartDate: newStartDate || undefined,
        }),
      });
      const json = (await res.json()) as {
        aiSettings?: AiRuntimeSettings;
        members?: AdminMember[];
        usageMonitor?: ApiUsageMonitor;
        needsConfirmWarning?: boolean;
        error?: string;
      };
      if (!res.ok || !json.members || !json.aiSettings) {
        throw new Error(json.error ?? "Failed to create intern account.");
      }
      syncResponse({
        aiSettings: json.aiSettings,
        members: json.members,
        usageMonitor: json.usageMonitor,
      });
      toast.success(
        json.needsConfirmWarning
          ? `Account created for ${newEmail.trim()}. Note: disable 'Confirm email' in Supabase Auth -> Providers -> Email so they can sign in right away.`
          : `Intern account created for ${newEmail.trim()}.`,
      );
      setNewEmail("");
      setNewPassword("");
      setShowNewPassword(false);
      setNewLimit("");
      setNewMaxReports("");
      setNewNameLastFirst("");
      setNewNameFirstLast("");
      setNewOffice("");
      setNewVerifier("");
      setNewDailyHours("");
      setNewTargetOjtHours("");
      setNewStartDate("");
      setShowOptionalDefaults(false);
      setCreateModalOpen(false);
    } catch (err) {
      setModalError(err instanceof Error ? err.message : "Could not create account.");
    } finally {
      setCreating(false);
    }
  }

  async function handleSaveDefault(e: React.FormEvent) {
    e.preventDefault();
    if (!defaultsChanged || savingDefault) return;
    setSavingDefault(true);
    try {
      const res = await fetch("/api/admin/users", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "update_default_limit",
          defaultDailyLimit: defaultLimit,
          defaultMaxReports: normalizedDefaultMaxReports,
        }),
      });
      const json = (await res.json()) as {
        aiSettings?: AiRuntimeSettings;
        members?: AdminMember[];
        usageMonitor?: ApiUsageMonitor;
        error?: string;
      };
      if (!res.ok || !json.members || !json.aiSettings) {
        throw new Error(json.error ?? "Failed to update default limits.");
      }
      syncResponse({
        aiSettings: json.aiSettings,
        members: json.members,
        usageMonitor: json.usageMonitor,
      });
      toast.success(
        `Saved defaults: ${json.aiSettings.defaultDailyLimit} prompts/day · ${
          json.aiSettings.defaultMaxReports === null
            ? "Unlimited reports"
            : `${json.aiSettings.defaultMaxReports} max saved reports`
        }.`,
      );
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Could not save default limits.");
    } finally {
      setSavingDefault(false);
    }
  }

  async function handleSaveAiControls(e: React.FormEvent) {
    e.preventDefault();
    if (!aiControlsChanged || savingAi) return;
    setSavingAi(true);
    try {
      const res = await fetch("/api/admin/users", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "update_ai_settings",
          activeTextModel,
          maxBulletsPerDay,
          maxChatMessages,
          globalRpmLimit,
        }),
      });
      const json = (await res.json()) as {
        aiSettings?: AiRuntimeSettings;
        members?: AdminMember[];
        usageMonitor?: ApiUsageMonitor;
        poolStatus?: PoolSnapshot;
        error?: string;
      };
      if (!res.ok || !json.members || !json.aiSettings) {
        throw new Error(json.error ?? "Failed to save AI controls.");
      }
      syncResponse({
        aiSettings: json.aiSettings,
        members: json.members,
        usageMonitor: json.usageMonitor,
        poolStatus: json.poolStatus,
      });
      toast.success(`AI settings updated: ${json.aiSettings.activeTextModel}.`);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Could not update AI controls.");
    } finally {
      setSavingAi(false);
    }
  }

  async function handleSaveMember(member: AdminMember, nextBlocked = member.isBlocked) {
    setBusyId(member.userId);
    try {
      const rawPrompt = (draftLimits[member.userId] ?? "").trim();
      const customDailyLimit = rawPrompt === "" ? null : Number(rawPrompt);
      const rawReports = (draftMaxReports[member.userId] ?? "").trim();
      const customMaxReports = rawReports === "" ? null : Number(rawReports);

      const res = await fetch("/api/admin/users", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "update_member",
          userId: member.userId,
          customDailyLimit,
          customMaxReports,
          isBlocked: nextBlocked,
        }),
      });
      const json = (await res.json()) as {
        aiSettings?: AiRuntimeSettings;
        members?: AdminMember[];
        usageMonitor?: ApiUsageMonitor;
        error?: string;
      };
      if (!res.ok || !json.members || !json.aiSettings) {
        throw new Error(json.error ?? "Failed to update member.");
      }
      syncResponse({
        aiSettings: json.aiSettings,
        members: json.members,
        usageMonitor: json.usageMonitor,
      });
      toast.success(`Updated limits for ${member.email}.`);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Update failed.");
    } finally {
      setBusyId(null);
    }
  }

  async function handleResetToday(member: AdminMember) {
    setBusyId(member.userId);
    try {
      const res = await fetch("/api/admin/users", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "reset_today", userId: member.userId }),
      });
      const json = (await res.json()) as {
        aiSettings?: AiRuntimeSettings;
        members?: AdminMember[];
        usageMonitor?: ApiUsageMonitor;
        error?: string;
      };
      if (!res.ok || !json.members || !json.aiSettings) {
        throw new Error(json.error ?? "Failed to reset today's count.");
      }
      syncResponse({
        aiSettings: json.aiSettings,
        members: json.members,
        usageMonitor: json.usageMonitor,
      });
      toast.success(`Reset today's prompt usage for ${member.email}.`);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Reset failed.");
    } finally {
      setBusyId(null);
    }
  }

  async function handleConfirmDeleteMember() {
    if (!confirmDeleteMember || deletingId) return;
    const target = confirmDeleteMember;
    setDeletingId(target.userId);
    try {
      const res = await fetch("/api/admin/users", {
        method: "DELETE",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ userId: target.userId }),
      });
      const json = (await res.json()) as {
        aiSettings?: AiRuntimeSettings;
        members?: AdminMember[];
        usageMonitor?: ApiUsageMonitor;
        poolStatus?: PoolSnapshot;
        error?: string;
      };
      if (!res.ok || !json.members || !json.aiSettings) {
        throw new Error(json.error ?? "Failed to delete intern account.");
      }
      syncResponse({
        aiSettings: json.aiSettings,
        members: json.members,
        usageMonitor: json.usageMonitor,
        poolStatus: json.poolStatus,
      });
      setConfirmDeleteMember(null);
      toast.success(`Deleted account ${target.email}.`);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Delete failed.");
    } finally {
      setDeletingId(null);
    }
  }

  const totalReports = members.reduce((acc, m) => acc + m.reportsCount, 0);
  const totalInterns = members.filter((m) => !m.isAdmin).length;
  const maxDayCount = Math.max(1, ...usageMonitor.dailySeries.map((d) => d.count));
  const rpdPct = Math.min(100, Math.round((usageMonitor.requestsToday / 1000) * 100));
  const rpmPct = Math.min(100, Math.round((usageMonitor.requestsLastMinute / 30) * 100));

  return (
    <div className="mx-auto w-full min-w-0 max-w-6xl space-y-6 pb-8">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
        <div>
          <h1 className="text-2xl sm:text-3xl font-medium tracking-tight text-foreground">
            Interns, AI Controls &amp; API Usage
          </h1>
          <p className="mt-1 text-sm text-secondary-ink">
            Monitor Groq API utilization, enforce per-intern limits, and manage team access
          </p>
        </div>

        <Button type="button" variant="accent" onClick={openCreateModal} className="w-full sm:w-auto sm:self-center">
          <UserPlus className="size-4" />
          <span>Add Intern</span>
        </Button>
      </div>

      {/* Summary metrics (clean figures + comparison, zero decorative progress bars) */}
      <div className="grid grid-cols-1 gap-3 min-[420px]:grid-cols-2 xl:grid-cols-4">
        <Card className="space-y-1.5 p-4 sm:p-5">
          <div className="flex items-center justify-between text-xs font-medium text-secondary-ink">
            <span>Registered Interns</span>
            <AppIcon name="users" className="size-5" />
          </div>
          <p className="text-3xl font-medium leading-none tracking-tight text-foreground tabular-nums">
            {totalInterns}
          </p>
          <p className="text-xs text-secondary-ink tabular-nums pt-0.5">{totalReports} total saved reports</p>
        </Card>

        <Card className="space-y-1.5 p-4 sm:p-5">
          <div className="flex items-center justify-between text-xs font-medium text-secondary-ink">
            <span>API Calls Today (Manila)</span>
            <AppIcon name="analytics" className="size-5" />
          </div>
          <p className="text-3xl font-medium leading-none tracking-tight text-foreground tabular-nums">
            {usageMonitor.requestsToday}{" "}
            <span className="text-xs font-normal text-muted-ink">/ 1,000 RPD</span>
          </p>
          <p className="text-xs text-secondary-ink tabular-nums pt-0.5">{rpdPct}% of daily ceiling</p>
        </Card>

        <Card className="space-y-1.5 p-4 sm:p-5">
          <div className="flex items-center justify-between text-xs font-medium text-secondary-ink">
            <span>Burst Rate (Last 60s)</span>
            <AppIcon name="clock" className="size-5" />
          </div>
          <p className="text-3xl font-medium leading-none tracking-tight text-foreground tabular-nums">
            {usageMonitor.requestsLastMinute}{" "}
            <span className="text-xs font-normal text-muted-ink">/ 30 RPM</span>
          </p>
          <p className="text-xs text-secondary-ink tabular-nums pt-0.5">{rpmPct}% of per-minute capacity</p>
        </Card>

        <Card className="space-y-1.5 p-4 sm:p-5">
          <div className="flex items-center justify-between text-xs font-medium text-secondary-ink">
            <span>Active Groq Model</span>
            <AppIcon name="settings" className="size-5" />
          </div>
          <p className="wrap-anywhere pt-1 font-mono text-xs font-medium text-foreground">{aiSettings.activeTextModel}</p>
          <p className="text-xs text-secondary-ink tabular-nums pt-0.5">{usageMonitor.requestsLast7Days} calls last 7 days</p>
        </Card>
      </div>

      {/* API Usage Monitor */}
      <Card className="space-y-4 p-4 sm:p-5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="text-sm font-medium text-foreground flex items-center gap-2">
              <AppIcon name="chart" className="size-4.5" />
              <span>API Usage &amp; Security Monitor</span>
            </h2>
            <p className="text-xs text-secondary-ink">
              Per-user 8 RPM burst guard, {aiSettings.globalRpmLimit} shared RPM cap, and multi-model load balancing (~90 RPM pooled)
            </p>
          </div>
          <span className="font-mono text-xs text-positive tabular-nums">
            Pool: {poolStatus.inFlight} active · {poolStatus.queued} queued
          </span>
        </div>

        {/* Live multi-model RPM pool status */}
        <div className="grid grid-cols-1 gap-2.5 md:grid-cols-3">
          {poolStatus.models.map((pm) => (
            <div
              key={pm.model}
              className="rounded-xl border border-line bg-canvas px-3 py-2.5 flex items-center justify-between gap-2"
            >
              <div className="min-w-0">
                <p className="wrap-anywhere font-mono text-xs font-medium text-foreground">{pm.model}</p>
                <p className="text-xs text-secondary-ink tabular-nums">{pm.callsLastMinute} / 24 soft RPM</p>
              </div>
              {pm.cooldownRemainingSeconds > 0 ? (
                <Badge variant="warning">Cooldown {pm.cooldownRemainingSeconds}s</Badge>
              ) : (
                <Badge variant="success">Ready</Badge>
              )}
            </div>
          ))}
        </div>

        <div className="grid grid-cols-1 gap-4 xl:grid-cols-12">
          {/* 7-day chart (wider focal chart + narrower breakdown lists) */}
          <div className="min-w-0 space-y-2.5 rounded-xl border border-line bg-canvas p-3 sm:p-4 xl:col-span-6">
            <p className="text-xs font-medium text-foreground">Last 7 Days Activity (Manila)</p>
            <div className="flex h-28 items-end gap-1 border-b border-line pt-2 sm:gap-2">
              {usageMonitor.dailySeries.map((day, idx) => {
                const heightPct = Math.max(8, Math.round((day.count / maxDayCount) * 100));
                const isLatest = idx === usageMonitor.dailySeries.length - 1;
                return (
                  <div key={day.date} className="flex-1 flex flex-col items-center gap-1 min-w-0">
                    <span className="text-xs font-mono text-secondary-ink tabular-nums">{day.count}</span>
                    <div className="w-full flex-1 flex items-end">
                      <div
                        className={`w-full rounded-t-md transition-[height,background-color] duration-200 ease-[cubic-bezier(0.22,1,0.36,1)] ${
                          isLatest ? "bg-brand" : "bg-line"
                        }`}
                        style={{ height: `${heightPct}%` }}
                        title={`${day.label}: ${day.count} requests`}
                      />
                    </div>
                    <span className="max-w-full truncate font-mono text-xs text-muted-ink" title={day.label}>{day.label.split(" ")[1]}</span>
                  </div>
                );
              })}
            </div>
          </div>

          {/* Endpoint breakdown */}
          <div className="min-w-0 space-y-2 rounded-xl border border-line bg-canvas p-3 sm:p-4 xl:col-span-3">
            <p className="text-xs font-medium text-foreground">Usage by Endpoint</p>
            {usageMonitor.byEndpoint.length === 0 ? (
              <p className="text-xs text-muted-ink">No API requests recorded yet</p>
            ) : (
              <div className="space-y-2">
                {usageMonitor.byEndpoint.map((ep) => (
                  <div key={ep.kind} className="flex items-center justify-between gap-2 text-xs">
                    <span className="text-foreground font-medium truncate">
                      {ENDPOINT_LABELS[ep.kind] ?? ep.kind}
                    </span>
                    <span className="font-mono text-secondary-ink shrink-0 tabular-nums">
                      <strong className="font-medium text-foreground">{ep.today}</strong> / {ep.total}
                    </span>
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* Model breakdown */}
          <div className="min-w-0 space-y-2 rounded-xl border border-line bg-canvas p-3 sm:p-4 xl:col-span-3">
            <p className="text-xs font-medium text-foreground">Usage by Groq Model</p>
            {usageMonitor.byModel.length === 0 ? (
              <p className="text-xs text-muted-ink">No model telemetry recorded yet</p>
            ) : (
              <div className="space-y-2">
                {usageMonitor.byModel.map((m) => (
                  <div key={m.model} className="flex items-center justify-between gap-2 text-xs">
                    <span className="font-mono text-foreground truncate">{m.model}</span>
                    <span className="font-mono text-secondary-ink shrink-0 tabular-nums">
                      <strong className="font-medium text-foreground">{m.today}</strong> / {m.total}
                    </span>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      </Card>

      {/* AI Model & Output Controls */}
      <Card className="p-4 sm:p-5">
        <form onSubmit={handleSaveAiControls} className="space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2">
            <div>
              <h2 className="text-sm font-medium text-foreground flex items-center gap-2">
                <AppIcon name="bot" className="size-4.5" />
                <span>AI Model &amp; Output Controls</span>
              </h2>
              <p className="text-xs text-secondary-ink">
                Switch active Groq models cleanly for traffic spikes with automatic fallback
              </p>
            </div>
            <span className="font-mono text-xs text-muted-ink">GPT-OSS 120B Pool</span>
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-4">
            <div>
              <label htmlFor="admin-text-model" className="block text-xs font-medium text-secondary-ink mb-1">
                Primary Chat / Report Model
              </label>
              <select
                id="admin-text-model"
                value={activeTextModel}
                onChange={(e) => setActiveTextModel(e.target.value as AllowedTextModel)}
                className="min-h-11 w-full min-w-0 cursor-pointer rounded-lg border border-control bg-canvas px-3 py-2 text-base font-medium text-foreground focus:border-brand focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand/35 sm:min-h-9 sm:text-xs"
              >
                {ALLOWED_TEXT_MODELS.map((m) => (
                  <option key={m.id} value={m.id}>
                    {m.label}
                  </option>
                ))}
              </select>
              <p className="mt-1 text-xs text-muted-ink">
                {ALLOWED_TEXT_MODELS.find((m) => m.id === activeTextModel)?.notes}
              </p>
            </div>

            <div>
              <label className="block text-xs font-medium text-secondary-ink mb-1">Max Bullets per Day Cell</label>
              <Input
                type="number"
                min={1}
                max={5}
                value={maxBulletsPerDay}
                onChange={(e) => setMaxBulletsPerDay(Math.max(1, Math.min(5, Number(e.target.value) || 3)))}
                className="text-xs font-medium tabular-nums"
              />
              <p className="mt-1 text-xs text-muted-ink">
                Keeps daily tasks inside 1 page (recommended: 3)
              </p>
            </div>

            <div>
              <label className="block text-xs font-medium text-secondary-ink mb-1">Max Chat Context Messages</label>
              <Input
                type="number"
                min={4}
                max={60}
                value={maxChatMessages}
                onChange={(e) => setMaxChatMessages(Math.max(4, Math.min(60, Number(e.target.value) || 16)))}
                className="text-xs font-medium tabular-nums"
              />
              <p className="mt-1 text-xs text-muted-ink">
                Messages kept before Clear Chat (default: 16)
              </p>
            </div>

            <div>
              <label className="block text-xs font-medium text-secondary-ink mb-1">Shared Team RPM Limit</label>
              <Input
                type="number"
                min={10}
                max={300}
                value={globalRpmLimit}
                onChange={(e) => setGlobalRpmLimit(Math.max(10, Math.min(300, Number(e.target.value) || 60)))}
                className="text-xs font-medium tabular-nums"
              />
              <p className="mt-1 text-xs text-muted-ink">
                Pooled across 3 models (default: 60 RPM)
              </p>
            </div>
          </div>

          <div className="flex justify-end">
            <Button type="submit" size="sm" className="w-full max-sm:min-h-11 sm:w-auto" disabled={savingAi || !aiControlsChanged}>
              <Save className="size-3.5" />
              <span>{savingAi ? "Saving…" : aiControlsChanged ? "Save AI" : "Saved"}</span>
            </Button>
          </div>
        </form>
      </Card>

      {/* Global Default Allowances */}
      <Card className="p-4 sm:p-5">
        <form onSubmit={handleSaveDefault} className="space-y-3">
          <div>
            <h2 className="text-sm font-medium text-foreground flex items-center gap-2">
              <AppIcon name="archive" className="size-4.5" />
              <span>Global Default Limits (All Interns)</span>
            </h2>
            <p className="text-xs text-secondary-ink">
              Daily allowance resets at 12:00 AM Manila time. Leave Max Saved Reports blank for unlimited
            </p>
          </div>

          <div className="flex flex-col gap-3 lg:flex-row lg:items-end lg:justify-between">
            <div className="grid min-w-0 grid-cols-1 gap-3 min-[420px]:grid-cols-2 lg:flex">
              <label className="flex min-w-0 flex-col gap-1.5 text-xs font-medium text-secondary-ink">
                Daily Prompts:
                <Input
                  type="number"
                  min={0}
                  max={1000}
                  value={defaultLimit}
                  onChange={(e) => setDefaultLimit(Number(e.target.value))}
                  className="font-medium tabular-nums lg:w-28"
                />
              </label>

              <label className="flex min-w-0 flex-col gap-1.5 text-xs font-medium text-secondary-ink">
                Max Saved Reports:
                <Input
                  type="number"
                  min={1}
                  max={10000}
                  placeholder="Unlimited"
                  value={defaultMaxReports}
                  onChange={(e) => setDefaultMaxReports(e.target.value)}
                  className="font-medium tabular-nums lg:w-32"
                />
              </label>
            </div>

            <Button type="submit" size="sm" className="w-full max-sm:min-h-11 lg:w-auto" disabled={savingDefault || !defaultsChanged}>
              <Save className="size-3.5" />
              <span>{savingDefault ? "Saving…" : defaultsChanged ? "Save" : "Saved"}</span>
            </Button>
          </div>
        </form>
      </Card>

      {/* Member list */}
      <Card className="overflow-hidden">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line px-4 py-3.5 sm:px-5">
          <h2 className="text-sm font-medium text-foreground">Members ({members.length})</h2>
          <span className="font-mono text-xs text-muted-ink tabular-nums">
            Defaults: {defaultLimit}/day ·{" "}
            {defaultMaxReports === "" ? "Unlimited reports" : `${defaultMaxReports} reports`}
          </span>
        </div>

        <div className="divide-y divide-line">
          {members.map((m) => {
            const anyMutationBusy = creating || savingAi || savingDefault || busyId !== null || deletingId !== null;
            const savedLimit = m.customDailyLimit === null ? "" : String(m.customDailyLimit);
            const savedReports = m.customMaxReports === null ? "" : String(m.customMaxReports);
            const memberChanged =
              (draftLimits[m.userId] ?? "") !== savedLimit || (draftMaxReports[m.userId] ?? "") !== savedReports;
            return (
              <div
                key={m.userId}
                className="p-4 sm:px-5 flex flex-col xl:flex-row xl:items-center xl:justify-between gap-3 hover:bg-canvas/70 transition-colors"
              >
                <div className="min-w-0 space-y-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <p className="min-w-0 wrap-anywhere text-sm font-medium text-foreground">{m.email}</p>
                    {m.isAdmin ? (
                      <Badge variant="default">Admin · Unlimited</Badge>
                    ) : m.isBlocked ? (
                      <Badge variant="destructive">Paused</Badge>
                    ) : (
                      <Badge variant="success">Active</Badge>
                    )}
                  </div>
                  <p className="wrap-anywhere text-xs text-secondary-ink tabular-nums">
                    {m.nameLastFirst || "No profile name"} · {m.office || "DNX"} ·{" "}
                    <strong className="font-medium text-foreground">{m.usedToday}</strong>
                    {!m.isAdmin && ` / ${m.effectiveDailyLimit}`} prompts today · {m.usedTotal} total ·{" "}
                    <strong className="font-medium text-foreground">{m.reportsCount}</strong>
                    {!m.isAdmin && ` / ${m.effectiveMaxReports === null ? "∞" : m.effectiveMaxReports}`} reports
                  </p>
                </div>

                {!m.isAdmin && (
                  <div className="grid min-w-0 grid-cols-2 items-center gap-2 sm:flex sm:flex-wrap xl:shrink-0">
                    <label className="flex min-w-0 flex-col gap-1.5 text-xs text-secondary-ink sm:flex-row sm:items-center">
                      Prompts:
                      <Input
                        type="number"
                        min={0}
                        max={1000}
                        placeholder={String(defaultLimit)}
                        value={draftLimits[m.userId] ?? ""}
                        onChange={(e) => setDraftLimits((prev) => ({ ...prev, [m.userId]: e.target.value }))}
                        className="min-h-11 bg-white px-2 font-medium tabular-nums sm:h-8 sm:min-h-8 sm:w-16 sm:text-xs"
                      />
                    </label>

                    <label className="flex min-w-0 flex-col gap-1.5 text-xs text-secondary-ink sm:flex-row sm:items-center">
                      Reports:
                      <Input
                        type="number"
                        min={1}
                        max={10000}
                        placeholder={defaultMaxReports === "" ? "∞" : defaultMaxReports}
                        value={draftMaxReports[m.userId] ?? ""}
                        onChange={(e) => setDraftMaxReports((prev) => ({ ...prev, [m.userId]: e.target.value }))}
                        className="min-h-11 bg-white px-2 font-medium tabular-nums sm:h-8 sm:min-h-8 sm:w-16 sm:text-xs"
                      />
                    </label>

                    <Button type="button" size="sm" className="max-sm:min-h-11" disabled={anyMutationBusy || !memberChanged} onClick={() => handleSaveMember(m)}>
                      <Save className="size-3.5" />
                      <span>{busyId === m.userId ? "Saving…" : memberChanged ? "Save" : "Saved"}</span>
                    </Button>

                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      className="max-sm:min-h-11"
                      disabled={anyMutationBusy || m.usedToday === 0}
                      onClick={() => handleResetToday(m)}
                    >
                      <RotateCcw className="size-3.5" />
                      <span>Reset</span>
                    </Button>

                    <Button
                      type="button"
                      size="sm"
                      variant={m.isBlocked ? "default" : "destructive"}
                      disabled={anyMutationBusy}
                      onClick={() => handleSaveMember(m, !m.isBlocked)}
                      className={`max-sm:min-h-11 ${m.isBlocked ? "bg-positive text-white hover:bg-positive" : ""}`}
                    >
                      {m.isBlocked ? (
                        <>
                          <PlayCircle className="size-3.5" />
                          <span>Allow</span>
                        </>
                      ) : (
                        <>
                          <PauseCircle className="size-3.5" />
                          <span>Pause</span>
                        </>
                      )}
                    </Button>

                    <Button
                      type="button"
                      size="sm"
                      variant="ghost"
                      disabled={anyMutationBusy}
                      onClick={() => setConfirmDeleteMember(m)}
                      aria-label={`Delete ${m.email}`}
                      title="Delete intern account"
                      className="text-muted-ink hover:text-red-700 hover:bg-red-50 max-sm:min-h-11"
                    >
                      <Trash2 className="size-3.5" />
                      <span>Delete</span>
                    </Button>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      </Card>

      {/* Create Intern Account Modal */}
      <Dialog open={createModalOpen} onOpenChange={setCreateModalOpen}>
        <DialogContent className="max-w-lg max-h-[92dvh] overflow-y-auto">
          <form onSubmit={handleCreateAccount}>
            <DialogHeader>
              <div className="flex items-start justify-between gap-2">
                <div className="flex items-center gap-2.5">
                  <span className="flex size-9 shrink-0 items-center justify-center rounded-lg bg-inset border border-line text-secondary-ink">
                    <UserPlus className="size-4" />
                  </span>
                  <div>
                    <DialogTitle>Create Intern Account</DialogTitle>
                    <DialogDescription>
                      Pre-provision an intern login (password or Google Sign-In) with optional custom limits
                    </DialogDescription>
                  </div>
                </div>
                <Button
                  type="button"
                  size="icon"
                  variant="ghost"
                  disabled={creating}
                  onClick={() => setCreateModalOpen(false)}
                  aria-label="Close modal"
                >
                  <X className="h-4 w-4" />
                </Button>
              </div>
            </DialogHeader>

            <div className="px-5 py-2 space-y-3">
              {modalError && (
                <div className="rounded-xl border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700">
                  {modalError}
                </div>
              )}

              <div>
                <label htmlFor="create-intern-email" className="block text-xs font-medium text-secondary-ink mb-1">
                  Email address
                </label>
                <Input
                  id="create-intern-email"
                  type="email"
                  required
                  autoFocus
                  value={newEmail}
                  onChange={(e) => setNewEmail(e.target.value)}
                  placeholder="intern@email.com"
                />
              </div>

              <div>
                <label htmlFor="create-intern-password" className="block text-xs font-medium text-secondary-ink mb-1">
                  Temporary password <span className="text-muted-ink font-normal">(optional for Google Sign-In)</span>
                </label>
                <div className="relative">
                  <Input
                    id="create-intern-password"
                    type={showNewPassword ? "text" : "password"}
                    minLength={8}
                    value={newPassword}
                    onChange={(e) => setNewPassword(e.target.value)}
                    placeholder="Optional (at least 8 characters)"
                    className="pr-9"
                  />
                  <button
                    type="button"
                    onClick={() => setShowNewPassword((v) => !v)}
                    aria-label={showNewPassword ? "Hide password" : "Show password"}
                    className="absolute right-2.5 top-1/2 -translate-y-1/2 text-muted-ink hover:text-foreground cursor-pointer"
                  >
                    {showNewPassword ? <EyeOff className="h-4 w-4" /> : <AppIcon name="eye" className="size-4" />}
                  </button>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label htmlFor="create-intern-prompts" className="block text-xs font-medium text-secondary-ink mb-1">
                    Daily prompt limit
                  </label>
                  <Input
                    id="create-intern-prompts"
                    type="number"
                    min={0}
                    max={1000}
                    value={newLimit}
                    onChange={(e) => setNewLimit(e.target.value)}
                    placeholder={`Default (${defaultLimit}/d)`}
                  />
                </div>
                <div>
                  <label htmlFor="create-intern-reports" className="block text-xs font-medium text-secondary-ink mb-1">
                    Max saved reports
                  </label>
                  <Input
                    id="create-intern-reports"
                    type="number"
                    min={1}
                    max={10000}
                    value={newMaxReports}
                    onChange={(e) => setNewMaxReports(e.target.value)}
                    placeholder={defaultMaxReports === "" ? "Unlimited (∞)" : `Default (${defaultMaxReports})`}
                  />
                </div>
              </div>

              {/* Optional Profile, Office & OJT Hour Defaults */}
              <div className="rounded-xl border border-line bg-canvas p-3 space-y-3">
                <button
                  type="button"
                  onClick={() => setShowOptionalDefaults((v) => !v)}
                  className="w-full flex items-center justify-between gap-2 text-xs font-medium text-foreground cursor-pointer"
                >
                  <span>Optional intern defaults (name, office, hours, start date)</span>
                  {showOptionalDefaults ? (
                    <ChevronUp className="h-4 w-4 text-muted-ink" />
                  ) : (
                    <ChevronDown className="h-4 w-4 text-muted-ink" />
                  )}
                </button>

                {showOptionalDefaults && (
                  <div className="space-y-2.5 pt-1 border-t border-line">
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                      <div>
                        <label htmlFor="create-intern-name-lf" className="block text-xs font-medium text-secondary-ink mb-1">
                          Header name (optional)
                        </label>
                        <Input
                          id="create-intern-name-lf"
                          type="text"
                          value={newNameLastFirst}
                          onChange={(e) => setNewNameLastFirst(e.target.value.toUpperCase())}
                          placeholder="DELA CRUZ, JUAN A."
                          className="bg-white uppercase text-xs"
                        />
                      </div>
                      <div>
                        <label htmlFor="create-intern-name-fl" className="block text-xs font-medium text-secondary-ink mb-1">
                          Signature name (optional)
                        </label>
                        <Input
                          id="create-intern-name-fl"
                          type="text"
                          value={newNameFirstLast}
                          onChange={(e) => setNewNameFirstLast(e.target.value.toUpperCase())}
                          placeholder="JUAN A. DELA CRUZ"
                          className="bg-white uppercase text-xs"
                        />
                      </div>
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                      <div>
                        <label htmlFor="create-intern-office" className="block text-xs font-medium text-secondary-ink mb-1">
                          Office / company (optional)
                        </label>
                        <Input
                          id="create-intern-office"
                          type="text"
                          value={newOffice}
                          onChange={(e) => setNewOffice(e.target.value)}
                          placeholder="DNX"
                          className="bg-white text-xs"
                        />
                      </div>
                      <div>
                        <label htmlFor="create-intern-verifier" className="block text-xs font-medium text-secondary-ink mb-1">
                          Default verified by (optional)
                        </label>
                        <Input
                          id="create-intern-verifier"
                          type="text"
                          value={newVerifier}
                          onChange={(e) => setNewVerifier(e.target.value.toUpperCase())}
                          placeholder="SUPERVISOR NAME"
                          className="bg-white uppercase text-xs"
                        />
                      </div>
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                      <div>
                        <label htmlFor="create-intern-daily-hrs" className="block text-xs font-medium text-secondary-ink mb-1">
                          Hours / day (opt.)
                        </label>
                        <Input
                          id="create-intern-daily-hrs"
                          type="number"
                          step="0.5"
                          min={0}
                          max={24}
                          value={newDailyHours}
                          onChange={(e) => setNewDailyHours(e.target.value)}
                          placeholder="8"
                          className="bg-white text-xs"
                        />
                      </div>
                      <div>
                        <label htmlFor="create-intern-ojt-hrs" className="block text-xs font-medium text-secondary-ink mb-1">
                          Target OJT hrs (opt.)
                        </label>
                        <Input
                          id="create-intern-ojt-hrs"
                          type="number"
                          min={40}
                          max={5000}
                          value={newTargetOjtHours}
                          onChange={(e) => setNewTargetOjtHours(e.target.value)}
                          placeholder="486"
                          className="bg-white text-xs"
                        />
                      </div>
                      <div>
                        <label htmlFor="create-intern-start" className="block text-xs font-medium text-secondary-ink mb-1">
                          Week 1 date (opt.)
                        </label>
                        <Input
                          id="create-intern-start"
                          type="date"
                          value={newStartDate}
                          onChange={(e) => setNewStartDate(e.target.value)}
                          className="bg-white text-xs"
                        />
                      </div>
                    </div>
                  </div>
                )}
              </div>
            </div>

            <DialogFooter>
              <Button type="button" variant="outline" disabled={creating} onClick={() => setCreateModalOpen(false)}>
                Cancel
              </Button>
              <Button type="submit" variant="accent" disabled={creating}>
                <UserPlus className="h-3.5 w-3.5" />
                <span>{creating ? "Creating..." : "Create Account"}</span>
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      {/* Delete Intern Account Confirmation Modal */}
      <Dialog
        open={confirmDeleteMember !== null}
        onOpenChange={(open) => {
          if (!open && !deletingId) setConfirmDeleteMember(null);
        }}
      >
        <DialogContent className="max-w-sm">
          <DialogHeader>
            <div className="flex items-start justify-between gap-2">
              <div className="flex items-center gap-2.5">
                <AppIcon name="trash" className="size-6 shrink-0" />
                <div>
                  <DialogTitle>Delete Intern Account?</DialogTitle>
                  <DialogDescription>
                    Permanently deletes <strong className="font-medium text-foreground">{confirmDeleteMember?.email}</strong>, login access,{" "}
                    {confirmDeleteMember?.reportsCount ?? 0} saved report{confirmDeleteMember?.reportsCount === 1 ? "" : "s"}, and template data.
                  </DialogDescription>
                </div>
              </div>
              <Button
                type="button"
                size="icon"
                variant="ghost"
                disabled={Boolean(deletingId)}
                onClick={() => setConfirmDeleteMember(null)}
                aria-label="Close delete confirmation"
              >
                <X className="h-4 w-4" />
              </Button>
            </div>
          </DialogHeader>

          <DialogFooter>
            <Button
              type="button"
              variant="outline"
              disabled={Boolean(deletingId)}
              onClick={() => setConfirmDeleteMember(null)}
            >
              Cancel
            </Button>
            <Button
              type="button"
              variant="destructive"
              disabled={Boolean(deletingId)}
              onClick={() => void handleConfirmDeleteMember()}
              className="bg-red-600 text-white border-red-600 hover:bg-red-700"
            >
              {deletingId ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Trash2 className="size-3.5" />}
              <span>{deletingId ? "Deleting..." : "Delete Account"}</span>
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
