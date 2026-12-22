import { NextResponse } from "next/server";
import { z } from "zod";
import { isAdminUser } from "@/lib/admin";
import {
  AI_PROVIDER_PRESETS,
  type AiProviderConnection,
  validateProviderInput,
  stripProvidersSecrets,
} from "@/lib/ai-providers-shared";
import {
  getAiProvidersConfig,
  saveAiProvidersConfig,
} from "@/lib/ai-providers-server";
import { pingAiProvider, serverFreeAiProvider } from "@/lib/ai/external-providers";
import { getUser } from "@/lib/supabase/server";

const ProviderInputSchema = z.object({
  id: z.string().optional(),
  kind: z.enum(["freeai", "groq", "gemini", "claude", "openai", "openrouter", "custom"]),
  apiFormat: z.enum(["openai_compatible", "anthropic_messages"]).optional(),
  label: z.string().trim().min(1).max(80),
  endpointUrl: z.string().trim().url().max(300),
  apiKey: z.string().max(400).optional(),
  defaultModel: z.string().trim().min(1).max(160),
  fallbackModels: z.array(z.string().trim().max(160)).max(20).default([]),
  autoChooseModel: z.boolean().default(false),
  tokenSaver: z.boolean().default(true),
  fallbackProviderId: z.string().nullable().optional(),
  priority: z.number().int().min(1).max(999).default(10),
  enabled: z.boolean().default(true),
  temperature: z.number().min(0).max(2).nullable().optional(),
  timeoutSeconds: z.number().int().min(5).max(180).nullable().optional(),
  organizationId: z.string().max(160).optional(),
  customHeadersJson: z.string().max(2000).optional(),
});

const SaveConfigSchema = z.object({
  routingMode: z.enum(["manual", "auto"]),
  providers: z.array(ProviderInputSchema).max(30),
});

export async function GET() {
  const { supabase, user } = await getUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  if (!isAdminUser(user)) return NextResponse.json({ error: "Forbidden" }, { status: 403 });

  const config = await getAiProvidersConfig(supabase, { sanitizeForClient: true, skipCache: true });
  return NextResponse.json({ config });
}

export async function PUT(req: Request) {
  const { supabase, user } = await getUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  if (!isAdminUser(user)) return NextResponse.json({ error: "Forbidden" }, { status: 403 });

  let raw: unknown;
  try {
    raw = await req.json();
  } catch {
    return NextResponse.json({ error: "Invalid request JSON." }, { status: 400 });
  }

  const parsed = SaveConfigSchema.safeParse(raw);
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues[0]?.message ?? "Invalid provider settings." },
      { status: 400 },
    );
  }

  const result = await saveAiProvidersConfig(supabase, parsed.data);
  if (!result.ok) {
    return NextResponse.json({ error: result.error }, { status: 400 });
  }

  return NextResponse.json({ ok: true, config: result.config });
}

export async function POST(req: Request) {
  const { supabase, user } = await getUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  if (!isAdminUser(user)) return NextResponse.json({ error: "Forbidden" }, { status: 403 });

  let body: { testServerFreeAI?: boolean; providerId?: string; draft?: z.infer<typeof ProviderInputSchema> } = {};
  try {
    body = (await req.json()) as typeof body;
  } catch {
    return NextResponse.json({ error: "Invalid request payload." }, { status: 400 });
  }

  if (body.testServerFreeAI === true) {
    const provider = serverFreeAiProvider();
    if (!provider) return NextResponse.json({ error: "FreeAI is not configured on the server." }, { status: 404 });
    return NextResponse.json(await pingAiProvider(provider));
  }

  const fullConfig = await getAiProvidersConfig(supabase, { sanitizeForClient: false, skipCache: true });

  let target: AiProviderConnection | undefined;
  if (body.providerId) {
    target = fullConfig.providers.find((p) => p.id === body.providerId);
  }

  if (body.draft) {
    const parsed = ProviderInputSchema.safeParse(body.draft);
    if (!parsed.success) {
      return NextResponse.json({ error: parsed.error.issues[0]?.message }, { status: 400 });
    }
    body.draft = parsed.data;
    const kind = body.draft.kind;
    const error = validateProviderInput(body.draft, !target || target.kind !== kind);
    if (error) return NextResponse.json({ error }, { status: 400 });
    const preset = AI_PROVIDER_PRESETS[kind];
    const resolvedKey = body.draft.apiKey?.trim() || target?.apiKey || "";
    target = {
      id: target?.id || body.draft.id || "draft",
      kind,
      apiFormat: body.draft.apiFormat ?? preset.format,
      label: body.draft.label,
      endpointUrl: body.draft.endpointUrl,
      apiKey: resolvedKey,
      hasApiKey: Boolean(resolvedKey),
      maskedApiKey: "",
      defaultModel: body.draft.defaultModel,
      fallbackModels: body.draft.fallbackModels ?? [],
      autoChooseModel: body.draft.autoChooseModel ?? false,
      tokenSaver: body.draft.tokenSaver ?? true,
      fallbackProviderId: body.draft.fallbackProviderId ?? null,
      priority: body.draft.priority ?? 10,
      enabled: body.draft.enabled ?? true,
      temperature: body.draft.temperature ?? null,
      timeoutSeconds: body.draft.timeoutSeconds ?? null,
      organizationId: body.draft.organizationId ?? "",
      customHeadersJson: body.draft.customHeadersJson ?? "",
    };
  }

  if (!target) {
    return NextResponse.json({ error: "AI connection not found." }, { status: 404 });
  }

  const testResult = await pingAiProvider(target);
  const testedAt = new Date().toISOString();

  // Persist status onto saved provider list if this provider exists in DB
  if (body.providerId && fullConfig.schemaReady && fullConfig.providers.some((p) => p.id === body.providerId)) {
    const updatedProviders = fullConfig.providers.map((p) =>
      p.id === body.providerId
        ? {
            ...p,
            lastStatus: (testResult.ok ? "connected" : "error") as "connected" | "error",
            lastTestedAt: testedAt,
            lastError: testResult.ok ? null : testResult.error,
          }
        : p,
    );
    await saveAiProvidersConfig(supabase, {
      routingMode: fullConfig.routingMode,
      providers: updatedProviders,
    });
  }

  return NextResponse.json({
    ...testResult,
    testedAt,
    providers: body.providerId
      ? stripProvidersSecrets(
          fullConfig.providers.map((p) =>
            p.id === body.providerId
              ? {
                  ...p,
                  lastStatus: testResult.ok ? "connected" : "error",
                  lastTestedAt: testedAt,
                  lastError: testResult.ok ? null : testResult.error,
                }
              : p,
          ),
        )
      : undefined,
  });
}
