"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { ChevronDown, ChevronUp, Loader2, Pencil, Save, Trash2 } from "@/components/icons/UiIcons";
import {
  AI_PROVIDER_PRESETS,
  GEMINI_FREE_CHAT_MODELS,
  GEMINI_FREE_MODEL_CATALOG,
  type AiProviderConnection,
  type AiProviderKind,
  type AiProvidersRuntimeConfig,
  type AiRoutingMode,
} from "@/lib/ai-providers-shared";
import { AppIcon } from "@/components/icons/AppIcon";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";

import { Input } from "@/components/ui/input";
import { toast } from "@/components/ui/toast";

export interface AccountRequestRow {
  id: string;
  email: string;
  clerk_user_id: string | null;
  full_name: string;
  office: string;
  auth_provider: string;
  status: string;
  notes: string;
  created_at: string;
  reviewed_at: string | null;
}

interface AdminRequestsAndProvidersProps {
  initialRequests: AccountRequestRow[];
  requestsSchemaReady: boolean;
  requestsError?: string | null;
  initialProvidersConfig: AiProvidersRuntimeConfig;
  serverFreeAI: boolean;
  canRouteSavedProviders: boolean;
}

function formatShortDate(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" });
}

interface DraftProviderForm {
  id?: string;
  kind: AiProviderKind;
  apiFormat: "openai_compatible" | "anthropic_messages";
  label: string;
  endpointUrl: string;
  apiKey: string;
  defaultModel: string;
  fallbackModelsText: string;
  autoChooseModel: boolean;
  tokenSaver: boolean;
  fallbackProviderId: string;
  priority: number;
  enabled: boolean;
  timeoutSeconds: string;
  temperature: string;
  organizationId: string;
  customHeadersJson: string;
}

function makeEmptyDraft(kind: AiProviderKind = "freeai", nextPriority = 10): DraftProviderForm {
  const p = AI_PROVIDER_PRESETS[kind];
  return {
    kind,
    apiFormat: p.format,
    label: p.name,
    endpointUrl: p.defaultEndpoint,
    apiKey: "",
    defaultModel: p.defaultModel,
    fallbackModelsText: p.suggestedModels.slice(1).join(", "),
    autoChooseModel: p.suggestedModels.length > 1,
    tokenSaver: kind !== "freeai",
    fallbackProviderId: "",
    priority: kind === "freeai" ? 1 : nextPriority,
    enabled: true,
    timeoutSeconds: "35",
    temperature: "",
    organizationId: "",
    customHeadersJson: "",
  };
}

function providerToDraft(p: AiProviderConnection): DraftProviderForm {
  return {
    id: p.id,
    kind: p.kind,
    apiFormat: p.apiFormat,
    label: p.label,
    endpointUrl: p.endpointUrl,
    apiKey: "",
    defaultModel: p.defaultModel,
    fallbackModelsText: (p.fallbackModels ?? []).join(", "),
    autoChooseModel: p.autoChooseModel,
    tokenSaver: p.tokenSaver !== false,
    fallbackProviderId: p.fallbackProviderId ?? "",
    priority: p.priority,
    enabled: p.enabled,
    timeoutSeconds: p.timeoutSeconds ? String(p.timeoutSeconds) : "35",
    temperature: p.temperature !== null && p.temperature !== undefined ? String(p.temperature) : "",
    organizationId: p.organizationId ?? "",
    customHeadersJson: p.customHeadersJson ?? "",
  };
}

export function AdminRequestsAndProviders({
  initialRequests,
  requestsSchemaReady,
  requestsError,
  initialProvidersConfig,
  serverFreeAI,
  canRouteSavedProviders,
}: AdminRequestsAndProvidersProps) {
  const router = useRouter();
  const [requests, setRequests] = useState<AccountRequestRow[]>(initialRequests);
  const [schemaReady, setSchemaReady] = useState<boolean>(requestsSchemaReady);
  const [reqLoadError, setReqLoadError] = useState<string | null>(requestsError ?? null);
  const [refreshingReqs, setRefreshingReqs] = useState(false);
  const [reviewingId, setReviewingId] = useState<string | null>(null);
  const [showReviewedHistory, setShowReviewedHistory] = useState(false);

  async function refreshRequestsList() {
    setRefreshingReqs(true);
    try {
      const res = await fetch("/api/account-requests", { cache: "no-store" });
      const json = (await res.json()) as {
        requests?: AccountRequestRow[];
        schemaReady?: boolean;
        error?: string;
      };
      if (!res.ok) {
        setReqLoadError(json.error ?? "Could not load intern requests.");
        return;
      }
      setReqLoadError(null);
      if (typeof json.schemaReady === "boolean") setSchemaReady(json.schemaReady);
      if (Array.isArray(json.requests)) setRequests(json.requests);
    } catch {
      // Keep current list on transient offline error
    } finally {
      setRefreshingReqs(false);
    }
  }

  useEffect(() => {
    let cancelled = false;
    fetch("/api/account-requests", { cache: "no-store" })
      .then((res) => res.json().then((json) => ({ ok: res.ok, json })))
      .then(({ ok, json }) => {
        if (cancelled) return;
        const payload = json as { requests?: AccountRequestRow[]; schemaReady?: boolean; error?: string };
        if (ok && Array.isArray(payload.requests)) {
          setRequests(payload.requests);
          setReqLoadError(null);
          if (typeof payload.schemaReady === "boolean") setSchemaReady(payload.schemaReady);
        } else if (!ok && payload.error) {
          setReqLoadError(payload.error);
        }
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, []);

  const [routingMode, setRoutingMode] = useState<AiRoutingMode>(initialProvidersConfig.routingMode);
  const [providers, setProviders] = useState<AiProviderConnection[]>(initialProvidersConfig.providers);
  const [editorOpen, setEditorOpen] = useState(false);
  const [showOptionalFields, setShowOptionalFields] = useState(false);
  const [draft, setDraft] = useState<DraftProviderForm>(() => makeEmptyDraft());
  const [savingProviders, setSavingProviders] = useState(false);
  const [testingId, setTestingId] = useState<string | null>(null);

  const pendingRequests = requests.filter((r) => r.status === "pending");
  const reviewedRequests = requests.filter((r) => r.status !== "pending");
  const activeProviders = providers.filter((p) => p.enabled && p.hasApiKey);

  async function handleReviewRequest(reqRow: AccountRequestRow, action: "approve" | "reject") {
    if (reviewingId) return;
    setReviewingId(reqRow.id);
    try {
      const res = await fetch("/api/account-requests", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id: reqRow.id, action }),
      });
      const json = (await res.json()) as { ok?: boolean; error?: string };
      if (!res.ok || !json.ok) {
        throw new Error(json.error ?? `Failed to ${action} request.`);
      }
      setRequests((prev) =>
        prev.map((r) =>
          r.id === reqRow.id
            ? { ...r, status: action === "approve" ? "approved" : "rejected", reviewed_at: new Date().toISOString() }
            : r,
        ),
      );
      toast.success(
        action === "approve"
          ? `Approved ${reqRow.email} — intern can now sign in.`
          : `Declined access request for ${reqRow.email}.`,
      );
      if (action === "approve") {
        router.refresh();
      }
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Could not process request.");
    } finally {
      setReviewingId(null);
    }
  }

  async function persistConfig(nextMode: AiRoutingMode, nextList: AiProviderConnection[]) {
    setSavingProviders(true);
    try {
      const res = await fetch("/api/admin/providers", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          routingMode: nextMode,
          providers: nextList.map((p) => ({
            id: p.id,
            kind: p.kind,
            apiFormat: p.apiFormat,
            label: p.label,
            endpointUrl: p.endpointUrl,
            ...(p.apiKey?.trim() ? { apiKey: p.apiKey.trim() } : {}),
            defaultModel: p.defaultModel,
            fallbackModels: p.fallbackModels,
            autoChooseModel: p.autoChooseModel,
            tokenSaver: p.tokenSaver !== false,
            fallbackProviderId: p.fallbackProviderId,
            priority: p.priority,
            enabled: p.enabled,
            temperature: p.temperature ?? null,
            timeoutSeconds: p.timeoutSeconds ?? null,
            organizationId: p.organizationId ?? "",
            customHeadersJson: p.customHeadersJson ?? "",
          })),
        }),
      });
      const json = (await res.json()) as {
        ok?: boolean;
        config?: AiProvidersRuntimeConfig;
        error?: string;
      };
      if (!res.ok || !json.ok || !json.config) {
        throw new Error(json.error ?? "Failed to save AI provider configuration.");
      }
      setRoutingMode(json.config.routingMode);
      setProviders(json.config.providers);
      toast.success("AI provider configuration saved.");
      return true;
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Could not save provider settings.");
      return false;
    } finally {
      setSavingProviders(false);
    }
  }

  async function handleSaveDraftProvider(e: React.FormEvent) {
    e.preventDefault();
    const isEditing = Boolean(draft.id);
    if (!isEditing && !draft.apiKey.trim()) {
      toast.error("API Key is required when adding a new API connection.");
      return;
    }
    if (!draft.label.trim() || !draft.endpointUrl.trim() || !draft.defaultModel.trim()) {
      toast.error("Please fill all required fields (Label, Endpoint URL, and Primary Model).");
      return;
    }

    const fallbackModels = draft.fallbackModelsText
      .split(",")
      .map((s) => s.trim())
      .filter((m) => m && m !== draft.defaultModel.trim());

    const nextConnection: AiProviderConnection = {
      id: draft.id || `prov-${crypto.randomUUID()}`,
      kind: draft.kind,
      apiFormat: draft.apiFormat,
      label: draft.label.trim(),
      endpointUrl: draft.endpointUrl.trim(),
      apiKey: draft.apiKey.trim() || undefined,
      hasApiKey: isEditing || Boolean(draft.apiKey.trim()),
      maskedApiKey: draft.apiKey.trim() ? "••••••••" : "",
      defaultModel: draft.defaultModel.trim(),
      fallbackModels,
      autoChooseModel: draft.autoChooseModel,
      tokenSaver: draft.tokenSaver,
      fallbackProviderId: draft.fallbackProviderId || null,
      priority: Number(draft.priority) || 10,
      enabled: draft.enabled,
      timeoutSeconds: draft.timeoutSeconds.trim() ? Number(draft.timeoutSeconds) || 35 : null,
      temperature: draft.temperature.trim() ? Number(draft.temperature) : null,
      organizationId: draft.organizationId.trim(),
      customHeadersJson: draft.customHeadersJson.trim(),
    };

    const nextList = isEditing
      ? providers.map((p) => (p.id === draft.id ? { ...p, ...nextConnection } : p))
      : draft.kind === "freeai" ? [nextConnection, ...providers] : [...providers, nextConnection];

    const ok = await persistConfig(routingMode, nextList);
    if (ok) {
      setDraft(makeEmptyDraft());
      setEditorOpen(false);
    }
  }

  async function handleTestProvider(providerId: string, testServerFreeAI = false) {
    if (testingId) return;
    setTestingId(providerId);
    try {
      const res = await fetch("/api/admin/providers", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(testServerFreeAI ? { testServerFreeAI } : { providerId }),
      });
      const json = (await res.json()) as {
        ok?: boolean;
        latencyMs?: number;
        modelUsed?: string;
        error?: string;
        providers?: AiProviderConnection[];
      };
      if (json.providers) {
        setProviders(json.providers);
      }
      if (json.ok) {
        toast.success(`Connected cleanly to ${json.modelUsed} (${json.latencyMs}ms).`);
      } else {
        toast.error(json.error ?? "Connection test failed.");
      }
    } catch {
      toast.error("Connection test request failed.");
    } finally {
      setTestingId(null);
    }
  }

  async function handleTestUnsavedDraft() {
    if (!draft.endpointUrl.trim() || !draft.defaultModel.trim()) {
      toast.error("Enter Endpoint URL and Primary Model before testing.");
      return;
    }
    if (!draft.id && !draft.apiKey.trim()) {
      toast.error("Enter an API Key to test this new connection.");
      return;
    }
    setTestingId("draft");
    try {
      const res = await fetch("/api/admin/providers", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          providerId: draft.id,
          draft: {
            id: draft.id,
            kind: draft.kind,
            apiFormat: draft.apiFormat,
            label: draft.label.trim() || "Draft API",
            endpointUrl: draft.endpointUrl.trim(),
            ...(draft.apiKey.trim() ? { apiKey: draft.apiKey.trim() } : {}),
            defaultModel: draft.defaultModel.trim(),
            fallbackModels: draft.fallbackModelsText
              .split(",")
              .map((s) => s.trim())
              .filter(Boolean),
            autoChooseModel: draft.autoChooseModel,
            tokenSaver: draft.tokenSaver,
            fallbackProviderId: draft.fallbackProviderId || null,
            priority: Number(draft.priority) || 10,
            enabled: draft.enabled,
            timeoutSeconds: draft.timeoutSeconds.trim() ? Number(draft.timeoutSeconds) || 35 : null,
            temperature: draft.temperature.trim() ? Number(draft.temperature) : null,
            organizationId: draft.organizationId.trim(),
            customHeadersJson: draft.customHeadersJson.trim(),
          },
        }),
      });
      const json = (await res.json()) as {
        ok?: boolean;
        latencyMs?: number;
        modelUsed?: string;
        error?: string;
      };
      if (json.ok) {
        toast.success(`Test passed (${json.modelUsed} in ${json.latencyMs}ms)!`);
      } else {
        toast.error(json.error ?? "Test failed.");
      }
    } finally {
      setTestingId(null);
    }
  }

  return (
    <div className="min-w-0 space-y-6">
      {/* 1. Pending Intern Account Requests */}
      <section id="requests" className="workspace-section space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="workspace-section-heading flex-wrap">
              <AppIcon name="approval" className="size-4.5 shrink-0" />
              <span>Intern access requests</span>
              <Badge variant={pendingRequests.length > 0 ? "warning" : "outline"} className="tabular-nums">
                {pendingRequests.length} Pending
              </Badge>
            </h2>
            <p className="text-xs text-secondary-ink mt-0.5">
              Review intern sign-up requests (email or Google) before granting workspace access
            </p>
          </div>

          <div className="flex w-full flex-wrap items-center gap-2 sm:w-auto">
            <Button
              type="button"
              size="sm"
              variant="outline"
              className="max-sm:min-h-11"
              disabled={refreshingReqs}
              onClick={() => void refreshRequestsList()}
            >
              <AppIcon name="refresh" className={`size-3.5 ${refreshingReqs ? "animate-spin" : ""}`} />
              <span>Refresh</span>
            </Button>
            {reviewedRequests.length > 0 && (
              <Button
                type="button"
                size="sm"
                variant="outline"
                className="max-sm:min-h-11"
                onClick={() => setShowReviewedHistory((v) => !v)}
              >
                <span>{showReviewedHistory ? "Hide reviewed" : `Show reviewed (${reviewedRequests.length})`}</span>
              </Button>
            )}
          </div>
        </div>

        {!schemaReady ? (
          <div className="wrap-anywhere rounded-xl border border-dashed border-control bg-canvas px-4 py-3 text-xs text-secondary-ink">
            Run <code className="font-mono text-foreground">supabase/migrations/0018_requests_and_ai_providers.sql</code> and <code className="font-mono text-foreground">0019_account_requests_clerk_rls.sql</code> in Supabase SQL Editor to enable intern approval requests and external AI API persistence.
          </div>
        ) : reqLoadError ? (
          <div className="wrap-anywhere rounded-xl border border-danger-line bg-danger-soft px-4 py-3 text-xs text-danger">
            Could not read access requests ({reqLoadError}). Ensure <code className="font-mono">0019_account_requests_clerk_rls.sql</code> is applied in Supabase SQL Editor.
          </div>
        ) : pendingRequests.length === 0 ? (
          <div className="rounded-xl border border-dashed border-line bg-canvas/60 px-4 py-3 text-xs text-muted-ink">
            No pending intern requests right now.
          </div>
        ) : (
          <div className="divide-y divide-line border-y border-line">
            {pendingRequests.map((reqRow) => (
              <div
                key={reqRow.id}
                className="flex min-w-0 flex-col justify-between gap-3 px-3 py-3 sm:flex-row sm:items-center sm:px-4"
              >
                <div className="min-w-0 space-y-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="min-w-0 wrap-anywhere text-sm font-medium text-foreground">
                      {reqRow.full_name || "Intern Applicant"}
                    </span>
                    <Badge variant="outline" className="gap-1 text-[11px]">
                      <AppIcon
                        name={reqRow.auth_provider === "google" ? "google" : "mail"}
                        className="size-3.5"
                      />
                      <span>{reqRow.auth_provider === "google" ? "Google" : "Email"}</span>
                    </Badge>
                    <Badge variant="outline" className="min-w-0 wrap-anywhere font-mono text-[11px]">
                      {reqRow.office || "DNX"}
                    </Badge>
                  </div>
                  <p className="wrap-anywhere font-mono text-xs text-secondary-ink">
                    {reqRow.email} · Requested {formatShortDate(reqRow.created_at)}
                  </p>
                </div>

                <div className="grid min-w-0 grid-cols-2 gap-2 sm:flex sm:shrink-0 sm:items-center">
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    disabled={reviewingId !== null}
                    onClick={() => void handleReviewRequest(reqRow, "reject")}
                    className="border-danger-line text-danger hover:bg-danger-soft max-sm:min-h-11 max-[360px]:px-2"
                  >
                    <AppIcon name="cancel" className="size-3.5" />
                    <span>Decline</span>
                  </Button>
                  <Button
                    type="button"
                    size="sm"
                    variant="accent"
                    className="max-sm:min-h-11 max-[360px]:px-2"
                    disabled={reviewingId !== null}
                    onClick={() => void handleReviewRequest(reqRow, "approve")}
                  >
                    {reviewingId === reqRow.id ? (
                      <Loader2 className="size-3.5 animate-spin" />
                    ) : (
                      <AppIcon name="approval" className="size-3.5" />
                    )}
                    <span>Approve</span>
                  </Button>
                </div>
              </div>
            ))}
          </div>
        )}

        {showReviewedHistory && reviewedRequests.length > 0 && (
          <div className="rounded-xl border border-line bg-canvas/70 p-3 space-y-2">
            <p className="text-xs font-medium text-secondary-ink">Previously Reviewed Requests</p>
            <div className="space-y-1.5">
              {reviewedRequests.map((r) => (
                <div
                  key={r.id}
                  className="flex flex-wrap items-center justify-between gap-2 text-xs bg-white rounded-lg border border-line px-3 py-2"
                >
                  <span className="min-w-0 wrap-anywhere font-mono text-foreground">
                    {r.email} ({r.full_name || "No name"})
                  </span>
                  <Badge variant={r.status === "approved" ? "success" : "destructive"}>
                    {r.status}
                  </Badge>
                </div>
              ))}
            </div>
          </div>
        )}
      </section>

      {/* 2. Connected External AI API Services & Multi-Provider Routing */}
      <section id="providers" className="workspace-section space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
          <div>
            <h2 className="workspace-section-heading">
              <AppIcon name="api-settings" className="size-4.5 shrink-0" />
              <span>AI connections and routing</span>
            </h2>
            <p className="text-xs text-secondary-ink mt-0.5">
              Choose a shared provider for chat, report drafts and template scanning. Personal connections take precedence for chat and drafts.
            </p>
          </div>

          <Button
            type="button"
            size="sm"
            variant="accent"
            className="self-start"
            disabled={!initialProvidersConfig.schemaReady}
            onClick={() => {
              const nextPrio = (providers.length + 1) * 10;
              setDraft(makeEmptyDraft(serverFreeAI || providers.some((p) => p.kind === "freeai") ? "gemini" : "freeai", nextPrio));
              setShowOptionalFields(false);
              setEditorOpen(true);
            }}
          >
            <AppIcon name="plus" className="size-4" />
            <span>Connect API</span>
          </Button>
        </div>

        {serverFreeAI && (
          <div className="workspace-record flex flex-wrap items-center justify-between gap-3">
            <div className="min-w-0 text-sm">
              <p className="font-medium">FreeAI · Server default</p>
              <p className="text-xs text-secondary-ink wrap-anywhere">
                {AI_PROVIDER_PRESETS.freeai.defaultModel} runs before saved connections. Managed with FREEAI_API_KEY.
              </p>
            </div>
            <Button type="button" variant="outline" size="sm" disabled={Boolean(testingId)}
              onClick={() => handleTestProvider("server-freeai", true)}>
              {testingId === "server-freeai" ? "Testing…" : "Test FreeAI"}
            </Button>
          </div>
        )}
        {!canRouteSavedProviders && (
          <p className="text-xs text-secondary-ink">
            Saved connections need SUPABASE_SERVICE_ROLE_KEY on the server to serve workspace requests.
            You can also set FREEAI_API_KEY directly on the server.
          </p>
        )}

        {/* Connected APIs Summary Strip */}
        <div className="rounded-xl border border-line bg-canvas p-3.5 space-y-3">
          <div className="flex flex-col justify-between gap-3 lg:flex-row lg:items-center">
            <div className="flex min-w-0 flex-wrap items-center gap-2 text-xs">
              <span className="font-medium text-foreground flex items-center gap-1.5">
                <AppIcon name="globe" className="size-4" />
                <span>Enabled saved connections ({activeProviders.length})</span>
              </span>
              {activeProviders.length === 0 ? (
                <span className="text-muted-ink">Using server settings</span>
              ) : (
                activeProviders.map((p) => (
                  <Badge
                    key={p.id}
                    variant={p.lastStatus === "error" ? "destructive" : "success"}
                    className="min-w-0 max-w-full flex-wrap gap-1 wrap-anywhere font-medium"
                  >
                    <AppIcon name="api" className="size-3.5" />
                    <span>{p.label}</span>
                    <span className="font-mono text-[10px] opacity-80">({p.defaultModel})</span>
                  </Badge>
                ))
              )}
            </div>

            <div className="grid min-w-0 gap-1.5 sm:grid-cols-[auto_minmax(0,1fr)] sm:items-center sm:gap-x-3">
              <label htmlFor="ai-routing-mode" className="text-xs font-medium text-secondary-ink">
                Routing:
              </label>
              <select
                id="ai-routing-mode"
                aria-describedby="ai-routing-description"
                disabled={savingProviders || !initialProvidersConfig.schemaReady}
                value={routingMode}
                onChange={(e) => {
                  const next = e.target.value as AiRoutingMode;
                  setRoutingMode(next);
                  void persistConfig(next, providers);
                }}
                className="min-h-11 w-full min-w-0 cursor-pointer rounded-lg border border-control bg-white px-2.5 py-1.5 text-base font-medium text-foreground sm:min-h-9 sm:w-auto sm:max-w-full sm:text-xs"
              >
                <option value="manual">Manual priority</option>
                <option value="auto">Automatic</option>
              </select>
              <p id="ai-routing-description" className="text-xs leading-relaxed text-secondary-ink sm:col-span-2">
                {routingMode === "auto" ? "Rotate between available providers." : "Use your provider order and fallback rules."}
              </p>
            </div>
          </div>
        </div>

        {/* List of Configured APIs */}
        {providers.length > 0 && (
          <div className="space-y-2.5">
            {providers.map((p) => {
              const allModels = [p.defaultModel, ...(p.fallbackModels ?? [])].filter(Boolean);
              const fallbackTarget = p.fallbackProviderId
                ? providers.find((x) => x.id === p.fallbackProviderId)?.label
                : null;
              return (
                <div
                  key={p.id}
                  className="workspace-record flex flex-col justify-between gap-3 xl:flex-row xl:items-center"
                >
                  <div className="min-w-0 space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <AppIcon name="api" className="size-4 shrink-0" />
                      <span className="min-w-0 wrap-anywhere text-sm font-medium text-foreground">{p.label}</span>
                      <Badge variant="outline" className="font-mono text-[11px] uppercase">
                        {p.kind}
                      </Badge>
                      <Badge variant={p.enabled ? "success" : "outline"}>
                        {p.enabled ? "Enabled" : "Paused"}
                      </Badge>
                      {p.lastStatus === "connected" && (
                        <Badge variant="success" className="font-mono text-[11px]">
                          Tested OK
                        </Badge>
                      )}
                      {p.lastStatus === "error" && (
                        <Badge variant="destructive" title={p.lastError ?? undefined}>
                          Test Failed
                        </Badge>
                      )}
                      {p.autoChooseModel && allModels.length > 1 && (
                        <Badge variant="outline" className="text-brand border-brand-line bg-brand-soft">
                          Auto-Choose ({allModels.length} models)
                        </Badge>
                      )}
                      {p.tokenSaver !== false && (
                        <Badge variant="outline" className="text-positive border-positive-line bg-positive-soft">
                          Token Saver ON
                        </Badge>
                      )}
                    </div>
                    <p className="wrap-anywhere font-mono text-xs text-secondary-ink">
                      {p.endpointUrl} · Key: {p.maskedApiKey || "saved"} · Primary: {p.defaultModel}
                    </p>
                    <p className="wrap-anywhere text-xs text-muted-ink">
                      Priority #{p.priority} ({p.priority < 50 ? "Primary before built-in" : "Fallback after built-in"})
                      {allModels.length > 1 ? ` · Models: ${allModels.join(" → ")}` : ""}
                      {fallbackTarget ? ` · Next fallback API: ${fallbackTarget}` : ""}
                    </p>
                  </div>

                  <div className="grid min-w-0 grid-cols-2 items-center gap-2 sm:flex sm:flex-wrap xl:shrink-0">
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      className="max-sm:min-h-11"
                      disabled={testingId !== null}
                      onClick={() => void handleTestProvider(p.id)}
                    >
                      {testingId === p.id ? (
                        <Loader2 className="size-3.5 animate-spin" />
                      ) : (
                        <AppIcon name="refresh" className="size-3.5" />
                      )}
                      <span>Test</span>
                    </Button>
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      className="max-sm:min-h-11"
                      disabled={savingProviders}
                      onClick={() =>
                        void persistConfig(
                          routingMode,
                          providers.map((item) =>
                            item.id === p.id ? { ...item, enabled: !item.enabled } : item,
                          ),
                        )
                      }
                    >
                      <span>{p.enabled ? "Pause" : "Enable"}</span>
                    </Button>
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      className="max-sm:min-h-11"
                      onClick={() => {
                        setDraft(providerToDraft(p));
                        setShowOptionalFields(true);
                        setEditorOpen(true);
                      }}
                    >
                      <Pencil className="size-3.5" />
                      <span>Edit</span>
                    </Button>
                    <Button
                      type="button"
                      size="icon"
                      variant="ghost"
                      className="max-sm:min-h-11 max-sm:w-full"
                      disabled={savingProviders}
                      onClick={() =>
                        void persistConfig(
                          routingMode,
                          providers.filter((item) => item.id !== p.id),
                        )
                      }
                      aria-label={`Remove ${p.label}`}
                    >
                      <Trash2 className="size-4 text-danger" />
                      <span className="sm:hidden">Remove</span>
                    </Button>
                  </div>
                </div>
              );
            })}
          </div>
        )}

        {/* Add / Edit API Service Panel */}
        {editorOpen && (
          <form
            onSubmit={(e) => void handleSaveDraftProvider(e)}
            className="min-w-0 space-y-4 rounded-xl border border-brand-line bg-canvas p-3 sm:p-4"
          >
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line pb-2.5">
              <div className="flex items-center gap-2">
                <AppIcon name="api" className="size-4.5" />
                <h3 className="min-w-0 wrap-anywhere text-sm font-medium text-foreground">
                  {draft.id ? `Edit ${draft.label}` : "Connect New AI Service"}
                </h3>
              </div>
              <Button type="button" size="sm" variant="ghost" onClick={() => setEditorOpen(false)}>
                Cancel
              </Button>
            </div>

            {/* Provider Presets */}
            <div className="space-y-1.5">
              <span className="block text-xs font-medium text-secondary-ink">
                Select Service Preset <Badge variant="outline" className="ml-1 text-[10px]">Required</Badge>
              </span>
              <div className="flex flex-wrap gap-1.5">
                {(Object.keys(AI_PROVIDER_PRESETS) as AiProviderKind[]).map((kindKey) => {
                  const preset = AI_PROVIDER_PRESETS[kindKey];
                  const active = draft.kind === kindKey;
                  return (
                    <button
                      key={kindKey}
                      type="button"
                      onClick={() => {
                        if (active) return;
                        if (!draft.id) {
                          setDraft(makeEmptyDraft(kindKey, (providers.length + 1) * 10));
                          return;
                        }
                        setDraft((prev) => ({
                          ...prev,
                          apiKey: "",
                          kind: kindKey,
                          apiFormat: preset.format,
                          label: prev.id ? prev.label : preset.name,
                          endpointUrl: preset.defaultEndpoint,
                          defaultModel: preset.defaultModel,
                          fallbackModelsText: preset.suggestedModels.slice(1).join(", "),
                        }));
                      }}
                      className={`rounded-lg border px-2.5 py-1 text-xs font-medium transition-colors cursor-pointer ${
                        active
                          ? "border-brand bg-brand text-white"
                          : "border-control bg-white text-foreground hover:bg-inset"
                      }`}
                    >
                      {preset.name}
                    </button>
                  );
                })}
              </div>
              <p className="text-xs text-secondary-ink">{AI_PROVIDER_PRESETS[draft.kind].notes}</p>
              {draft.kind === "freeai" && (
                <a href="https://www.freeai.com/settings/api" target="_blank" rel="noopener noreferrer"
                  className="inline-block py-1 text-sm font-medium text-brand-strong underline">
                  Create a FreeAI token
                </a>
              )}
            </div>

            {/* Required Connection Fields */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="flex items-center gap-1.5 text-xs font-medium text-foreground mb-1">
                  <span>Connection Name</span>
                  <Badge variant="destructive" className="text-[10px] px-1.5 py-0">Required</Badge>
                </label>
                <Input
                  required
                  value={draft.label}
                  onChange={(e) => setDraft({ ...draft, label: e.target.value })}
                  placeholder="e.g. Google Gemini Flash"
                  className="bg-white text-xs"
                />
              </div>

              <div>
                <label className="flex items-center gap-1.5 text-xs font-medium text-foreground mb-1">
                  <span>API Endpoint URL</span>
                  <Badge variant="destructive" className="text-[10px] px-1.5 py-0">Required</Badge>
                </label>
                <Input
                  required
                  type="url"
                  readOnly={draft.kind === "freeai"}
                  value={draft.endpointUrl}
                  onChange={(e) => setDraft({ ...draft, endpointUrl: e.target.value })}
                  placeholder="https://..."
                  className="bg-white font-mono text-xs"
                />
              </div>

              <div>
                <label className="flex items-center gap-1.5 text-xs font-medium text-foreground mb-1">
                  <span>API Key</span>
                  <Badge variant={draft.id ? "outline" : "destructive"} className="text-[10px] px-1.5 py-0">
                    {draft.id ? "Optional on edit (keeps current)" : "Required"}
                  </Badge>
                </label>
                <Input
                  type="password"
                  required={!draft.id}
                  value={draft.apiKey}
                  onChange={(e) => setDraft({ ...draft, apiKey: e.target.value })}
                  placeholder={
                    draft.id ? "Leave blank to keep saved key" : AI_PROVIDER_PRESETS[draft.kind].keyPlaceholder
                  }
                  className="bg-white font-mono text-xs"
                />
              </div>

              <div>
                <label className="flex items-center gap-1.5 text-xs font-medium text-foreground mb-1">
                  <span>Primary Model ID</span>
                  <Badge variant="destructive" className="text-[10px] px-1.5 py-0">Required</Badge>
                </label>
                {draft.kind === "gemini" ? (
                  <select
                    value={draft.defaultModel}
                    onChange={(e) => setDraft({ ...draft, defaultModel: e.target.value })}
                    className="w-full rounded-lg border border-control bg-white px-2.5 py-2 font-mono text-xs text-foreground"
                  >
                    {GEMINI_FREE_MODEL_CATALOG.filter(
                      (m) => m.category === "text" || m.category === "gemma",
                    ).map((m) => (
                      <option key={m.id} value={m.id}>
                        {m.id} ({m.rpm} · {m.rpd})
                      </option>
                    ))}
                  </select>
                ) : (
                  <Input
                    required
                    value={draft.defaultModel}
                    onChange={(e) => setDraft({ ...draft, defaultModel: e.target.value })}
                    placeholder="e.g. gpt-4o-mini"
                    className="bg-white font-mono text-xs"
                  />
                )}
              </div>
            </div>

            {draft.kind === "gemini" && (
              <div className="rounded-xl border border-brand-line bg-brand-soft/70 p-3 space-y-2.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <p className="text-xs font-medium text-foreground">
                      Single-Key Free Gemini, Gemma &amp; Unlimited Live Stack
                    </p>
                    <p className="text-[11px] text-secondary-ink">
                      Only active free-tier models are listed. Your one API key also enables{" "}
                      <code className="font-mono">gemini-3.8-live</code> / <code className="font-mono">gemini-4-live</code> (Live Voice) and{" "}
                      <code className="font-mono">gemini-3.5-transcribe-live</code> (Unlimited Dictation).
                    </p>
                  </div>
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    onClick={() => {
                      setDraft((prev) => ({
                        ...prev,
                        defaultModel: GEMINI_FREE_CHAT_MODELS[0],
                        fallbackModelsText: GEMINI_FREE_CHAT_MODELS.slice(1).join(", "),
                        autoChooseModel: true,
                        tokenSaver: true,
                      }));
                    }}
                    className="bg-white"
                  >
                    Auto-Fill All Free Fallbacks
                  </Button>
                </div>

                <div className="flex flex-wrap gap-1.5">
                  {GEMINI_FREE_MODEL_CATALOG.map((m) => {
                    const isLiveOrStt =
                      m.category === "live_voice" ||
                      m.category === "live_transcribe" ||
                      m.category === "batch_transcribe";
                    const selectedList = [
                      draft.defaultModel.trim(),
                      ...draft.fallbackModelsText.split(",").map((x) => x.trim()),
                    ];
                    const active = selectedList.includes(m.id);
                    return (
                      <button
                        key={m.id}
                        type="button"
                        disabled={isLiveOrStt}
                        title={m.notes}
                        onClick={() => {
                          if (isLiveOrStt) return;
                          const fallbacks = draft.fallbackModelsText
                            .split(",")
                            .map((s) => s.trim())
                            .filter(Boolean);
                          if (draft.defaultModel === m.id) return;
                          const nextFallbacks = fallbacks.includes(m.id)
                            ? fallbacks.filter((x) => x !== m.id)
                            : [...fallbacks, m.id];
                          setDraft((prev) => ({
                            ...prev,
                            fallbackModelsText: nextFallbacks.join(", "),
                          }));
                        }}
                        className={`rounded-md border px-2 py-1 text-[11px] font-mono transition-colors ${
                          isLiveOrStt
                            ? "border-positive-line bg-positive-soft text-positive cursor-default"
                            : active
                              ? "border-brand bg-brand text-white cursor-pointer"
                              : "border-control bg-white text-secondary-ink hover:bg-inset cursor-pointer"
                        }`}
                      >
                        {m.id} · {m.rpd}
                      </button>
                    );
                  })}
                </div>
              </div>
            )}

            {/* Optional Model Fallback, Auto-Choose & Advanced Options */}
            <div className="rounded-xl border border-line bg-white p-3 space-y-3">
              <button
                type="button"
                onClick={() => setShowOptionalFields((v) => !v)}
                className="w-full flex items-center justify-between text-xs font-medium text-foreground cursor-pointer"
              >
                <span className="flex items-center gap-2">
                  <span>Fallback Models, Auto-Choose &amp; Optional Settings</span>
                  <Badge variant="outline" className="text-[10px]">Optional</Badge>
                </span>
                {showOptionalFields ? <ChevronUp className="size-4" /> : <ChevronDown className="size-4" />}
              </button>

              {showOptionalFields && (
                <div className="space-y-3 pt-2 border-t border-line">
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                      <label className="flex items-center gap-1.5 text-xs font-medium text-secondary-ink mb-1">
                        <span>Fallback Models (comma-separated)</span>
                        <Badge variant="outline" className="text-[10px]">Optional</Badge>
                      </label>
                      <Input
                        value={draft.fallbackModelsText}
                        onChange={(e) => setDraft({ ...draft, fallbackModelsText: e.target.value })}
                        placeholder="gemini-2.5-pro, gemini-2.0-flash"
                        className="font-mono text-xs"
                      />
                    </div>

                    <div>
                      <label className="flex items-center gap-1.5 text-xs font-medium text-secondary-ink mb-1">
                        <span>Fallback to Another Connected API</span>
                        <Badge variant="outline" className="text-[10px]">Optional</Badge>
                      </label>
                      <select
                        value={draft.fallbackProviderId}
                        onChange={(e) => setDraft({ ...draft, fallbackProviderId: e.target.value })}
                        className="w-full rounded-lg border border-control bg-white px-2.5 py-2 text-xs text-foreground"
                      >
                        <option value="">Built-in default pool</option>
                        {providers
                          .filter((x) => x.id !== draft.id)
                          .map((x) => (
                            <option key={x.id} value={x.id}>
                              {x.label} ({x.defaultModel})
                            </option>
                          ))}
                      </select>
                    </div>
                  </div>

                  <div className="space-y-2">
                    <label className="flex items-center gap-2 text-xs font-medium text-foreground cursor-pointer">
                      <input
                        type="checkbox"
                        checked={draft.autoChooseModel}
                        onChange={(e) => setDraft({ ...draft, autoChooseModel: e.target.checked })}
                        className="size-4 accent-brand"
                      />
                      <span>
                        Auto-Choose from this API&apos;s model list (rotates &amp; falls back automatically across Primary + Fallback models)
                      </span>
                    </label>

                    <label className="flex items-center gap-2 text-xs font-medium text-positive cursor-pointer">
                      <input
                        type="checkbox"
                        checked={draft.tokenSaver}
                        onChange={(e) => setDraft({ ...draft, tokenSaver: e.target.checked })}
                        className="size-4 accent-positive"
                      />
                      <span>
                        Token Saver Mode (Recommended — compacts empty report fields, trims history for 16K-TPM Gemma models, and skips unused tool schemas)
                      </span>
                    </label>
                  </div>

                  <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2 xl:grid-cols-4">
                    <div>
                      <label className="block text-xs text-secondary-ink mb-1">Priority (1 = First)</label>
                      <Input
                        type="number"
                        min={1}
                        max={999}
                        value={draft.priority}
                        onChange={(e) => setDraft({ ...draft, priority: Number(e.target.value) || 10 })}
                        className="text-xs font-mono"
                      />
                      <span className="text-[10px] text-muted-ink">&lt;50 runs first · 50+ fallback</span>
                    </div>
                    <div>
                      <label className="block text-xs text-secondary-ink mb-1">API Protocol</label>
                      <select
                        disabled={draft.kind === "freeai"}
                        value={draft.apiFormat}
                        onChange={(e) =>
                          setDraft({
                            ...draft,
                            apiFormat: e.target.value as "openai_compatible" | "anthropic_messages",
                          })
                        }
                        className="w-full rounded-lg border border-control bg-white px-2 py-2 text-xs"
                      >
                        <option value="openai_compatible">OpenAI-Compatible</option>
                        <option value="anthropic_messages">Anthropic Messages</option>
                      </select>
                    </div>
                    <div>
                      <label className="block text-xs text-secondary-ink mb-1">Timeout (sec)</label>
                      <Input
                        type="number"
                        min={5}
                        max={180}
                        value={draft.timeoutSeconds}
                        onChange={(e) => setDraft({ ...draft, timeoutSeconds: e.target.value })}
                        placeholder="35"
                        className="text-xs font-mono"
                      />
                    </div>
                    <div>
                      <label className="block text-xs text-secondary-ink mb-1">Temperature</label>
                      <Input
                        type="number"
                        step="0.1"
                        min={0}
                        max={2}
                        value={draft.temperature}
                        onChange={(e) => setDraft({ ...draft, temperature: e.target.value })}
                        placeholder="Default"
                        className="text-xs font-mono"
                      />
                    </div>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                    <div>
                      <label className="block text-xs text-secondary-ink mb-1">Organization / Project ID (opt.)</label>
                      <Input
                        value={draft.organizationId}
                        onChange={(e) => setDraft({ ...draft, organizationId: e.target.value })}
                        placeholder="Optional org header"
                        className="text-xs font-mono"
                      />
                    </div>
                    <div>
                      <label className="block text-xs text-secondary-ink mb-1">Custom Headers JSON (opt.)</label>
                      <Input
                        value={draft.customHeadersJson}
                        onChange={(e) => setDraft({ ...draft, customHeadersJson: e.target.value })}
                        placeholder='{"HTTP-Referer": "https://accomplishai.vercel.app"}'
                        className="text-xs font-mono"
                      />
                    </div>
                  </div>
                </div>
              )}
            </div>

            <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap sm:items-center sm:justify-end">
              <Button
                type="button"
                size="sm"
                variant="outline"
                className="max-sm:min-h-11"
                disabled={testingId !== null || savingProviders}
                onClick={() => void handleTestUnsavedDraft()}
              >
                {testingId === "draft" ? (
                  <Loader2 className="size-3.5 animate-spin" />
                ) : (
                  <AppIcon name="refresh" className="size-3.5" />
                )}
                <span>Test Connection</span>
              </Button>
              <Button type="submit" size="sm" variant="accent" className="max-sm:min-h-11" disabled={savingProviders}>
                {savingProviders ? <Loader2 className="size-3.5 animate-spin" /> : <Save className="size-3.5" />}
                <span>{draft.id ? "Update Connection" : "Save Connection"}</span>
              </Button>
            </div>
          </form>
        )}
      </section>
    </div>
  );
}
