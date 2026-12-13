import { NextResponse } from "next/server";
import { z } from "zod";
import { getUser } from "@/lib/supabase/server";
import { isAdminUser } from "@/lib/admin";
import { listSavedReports } from "@/lib/supabase/report-list";
import { hoursChartReply, requestedAccomplishmentChart } from "@/lib/ai/accomplishment-chart";
import { checkBurstRateLimit, getManilaTodayIso, getQuotaAndAiSettings, getUserQuotaStatus } from "@/lib/admin";
import {
  resolveWeekNumber,
  inferNextWeekRange,
  getNonWorkingWeekMondays,
} from "@/lib/internship-calendar";
import { calculateOjtProgress } from "@/lib/ojt-progress";
import { groqErrorResponse, stripThinkingTags } from "@/lib/ai/groq";
import { localChatGptUser } from "@/lib/ai/local-chatgpt-auth";
import { getPersonalGroqClient, recordTextPrompt } from "@/lib/ai/personal-groq";
import { groqChatWithToolsStream, type GroqMessage, type GroqTool } from "@/lib/ai/chat-tools";
import { encodeSseEvent, friendlyToolStatus, sseResponseHeaders } from "@/lib/ai/chat-stream";
import { runGeminiWebSearch, type WebSearchSource } from "@/lib/ai/web-search";
import { compactJsonString, needsWorkspaceTools } from "@/lib/ai/token-saver";
import { emptyReport, reportDataSchema, type ReportData } from "@/lib/report-schema";
import { computeReportStatus } from "@/lib/mcp/accomplish-mcp-server";
import { openAccomplishMcpSession, type AccomplishMcpSession } from "@/lib/mcp/in-memory-bridge";

function looksLikeUnappliedGlobalMutation(reply: string): boolean {
  return /\b(?:i(?:'ve| have)?\s+)?(?:created|updated|filled|recorded|cleared|deleted|saved|marked|unmarked|added)\b[\s\S]{0,65}\b(?:weekly\s+report|report|accomplishment|holiday|profile|verifier|start\s+date|field(?:s)?)\b/i.test(
    reply,
  );
}

const WEB_SEARCH_TOOL: GroqTool = {
  type: "function",
  function: {
    name: "search_web",
    description:
      "Search Google for up-to-date facts, news, official documentation, releases, or prices.",
    parameters: {
      type: "object",
      properties: {
        query: { type: "string", description: "Clear search query" },
      },
      required: ["query"],
    },
  },
};

const requestSchema = z.object({
  currentPath: z.string().max(120).optional().default("/"),
  reasoningMode: z.enum(["fast", "think"]).optional().default("fast"),
  webSearch: z.boolean().optional().default(false),
  messages: z
    .array(
      z.object({
        role: z.enum(["user", "assistant"]),
        content: z.string().trim().min(1).max(6000),
      }),
    )
    .min(1)
    .max(1000),
  attachments: z
    .array(
      z.object({
        name: z.string().trim().min(1).max(120),
        textContent: z.string().trim().min(1).max(12000),
      }),
    )
    .max(3)
    .optional()
    .default([]),
  images: z
    .array(
      z.object({
        name: z.string().trim().min(1).max(120),
        dataUrl: z
          .string()
          .trim()
          .refine((v) => v.startsWith("data:image/"), "Invalid image data URL.")
          .pipe(z.string().max(650_000)),
        mimeType: z.string().trim().max(60),
      }),
    )
    .max(3)
    .optional()
    .default([]),
});

export async function POST(request: Request) {
  const { supabase, user } = await getUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const body = requestSchema.safeParse(await request.json().catch(() => null));
  if (!body.success) {
    return NextResponse.json({ error: body.error.issues[0]?.message ?? "Invalid chat request." }, { status: 400 });
  }

  let mcpSession: AccomplishMcpSession | null = null;
  try {
    const { quota: quotaBefore, aiSettings } = await getQuotaAndAiSettings(supabase, user.id, user.email);
    const contextWindowSize = Math.max(2, aiSettings.maxChatMessages);

    if (quotaBefore.isBlocked) {
      return NextResponse.json(
        { error: "Your AI prompt access is currently paused by the admin." },
        { status: 403 },
      );
    }
    const latest = body.data.messages.at(-1);
    const chartType = latest?.role === "user" && body.data.images.length === 0 && body.data.attachments.length === 0
      ? requestedAccomplishmentChart(latest.content)
      : null;
    if (chartType) {
      const reply = hoursChartReply(await listSavedReports(supabase, user.id), chartType, latest?.content);
      return NextResponse.json({ reply });
    }
    const personalGroq = await getPersonalGroqClient(supabase, user.id);
    if (!personalGroq && !quotaBefore.allowed) {
      return NextResponse.json(
        {
          error: `Daily AI prompt limit reached (${quotaBefore.usedToday}/${quotaBefore.dailyLimit} used today).`,
          quota: quotaBefore,
        },
        { status: 429 },
      );
    }

    const burst = personalGroq ? null : await checkBurstRateLimit(supabase, user.id, quotaBefore.isAdmin, aiSettings.globalRpmLimit);
    if (burst && !burst.allowed) {
      return NextResponse.json(
        {
          error:
            burst.reason === "global"
              ? `High concurrent AI traffic (${burst.count}/${burst.limit} shared RPM). Retrying shortly...`
              : `Too many requests in one minute (${burst.count}/${burst.limit} RPM). Wait a few seconds.`,
          retryAfterSeconds: burst.retryAfterSeconds,
        },
        { status: 429, headers: { "Retry-After": String(burst.retryAfterSeconds) } },
      );
    }

    const localChatGptUserId = personalGroq ? undefined : await localChatGptUser(request, user.id);
    const [{ data: profile }, { data: tpl }, reportRows] = await Promise.all([
      supabase
        .from("profiles")
        .select(
          "name_last_first, name_first_last, office, default_verifier, default_daily_hours, internship_start_date, target_ojt_hours",
        )
        .eq("id", user.id)
        .maybeSingle(),
      supabase
        .from("templates")
        .select("id, name, status, updated_at")
        .eq("user_id", user.id)
        .eq("is_active", true)
        .maybeSingle(),
      listSavedReports(supabase, user.id),
    ]);

    const holidayMondays = getNonWorkingWeekMondays(user.user_metadata.holiday_mondays, user.user_metadata.calendar_days);
    const startIso = profile?.internship_start_date ?? null;
    const targetOjtHours = profile?.target_ojt_hours ?? 486;

    const reportsSnapshot = reportRows.map((r) => {
      const rawSd =
        r.structured_data && typeof r.structured_data === "object" && !Array.isArray(r.structured_data)
          ? r.structured_data
          : {};
      const sdRes = reportDataSchema.safeParse(rawSd);
      const parsed = sdRes.success ? sdRes.data : emptyReport();
      const st = computeReportStatus(parsed);
      return {
        id: r.id,
        updated_at: r.updated_at,
        structured_data: parsed,
        week: resolveWeekNumber(startIso, parsed.date_from, holidayMondays),
        title: r.title,
        date_from: parsed.date_from,
        date_to: parsed.date_to,
        hours_this_week: parsed.hours_this_week,
        total_hours_worked: parsed.total_hours_worked,
        is_complete: st.isComplete,
        missing: st.missingEssential.map((m) => m.label),
      };
    });

    const {completedHours, weeks: calendarWeeks, finishIso} = calculateOjtProgress({
      reports: reportsSnapshot, startIso, todayIso: getManilaTodayIso(), holidayMondays,
      calendarDays: user.user_metadata.calendar_days, target: targetOjtHours, dailyHours: profile?.default_daily_hours ?? 8,
    });
    const missing = calendarWeeks.filter(w => w.status === "missing");
    if (latest?.role === "user" && /^find missing weeks in my reports[.!?]?$/i.test(latest.content.trim())
        && !body.data.attachments.length && !body.data.images.length) {
      const reply = !startIso ? "Set your internship start date in [Profile](/profile) to check for missing weeks."
        : !missing.length ? "Every past reporting week has a saved report. [Check drafts](/dashboard#weeks)."
        : ["**Missing reports**", "", ...missing.map(w => `- Week ${w.weekNumber} · ${w.fromText} – ${w.toText}`),
          "", "[Open the week tracker](/dashboard#weeks) to start a missing report."].join("\n");
      return NextResponse.json({reply});
    }
    const nextWeek = inferNextWeekRange({
      startIso,
      holidayMondays,
      existingReports: reportsSnapshot,
    });

    const openReportMatch = body.data.currentPath.match(/^\/reports\/([0-9a-f-]{36})/i);
    let activeOpenReport: {
      id: string;
      title: string;
      status: ReturnType<typeof computeReportStatus>;
      structured_data: ReportData;
    } | null = null;
    if (openReportMatch) {
      const openRow = (reportRows ?? []).find((r) => r.id === openReportMatch[1]);
      const targetRow =
        openRow ??
        (
          await supabase
            .from("reports")
            .select("id, title, structured_data")
            .eq("id", openReportMatch[1])
            .eq("user_id", user.id)
            .maybeSingle()
        ).data;
      if (targetRow) {
        const rawSd =
          targetRow.structured_data && typeof targetRow.structured_data === "object" && !Array.isArray(targetRow.structured_data)
            ? targetRow.structured_data
            : {};
        const parsedRes = reportDataSchema.safeParse(rawSd);
        const parsed = parsedRes.success ? parsedRes.data : emptyReport();
        activeOpenReport = {
          id: targetRow.id,
          title: targetRow.title,
          status: computeReportStatus(parsed),
          structured_data: parsed,
        };
      }
    }

    const requestedWeeks = new Set(Array.from((latest?.content ?? "").matchAll(/\b(?:week|wk)\s*#?\s*(\d+)\b/gi), m => Number(m[1])));
    const priority = (week: number | null) => Number(week !== null && requestedWeeks.has(week));
    const compactReports = [...reportsSnapshot].sort((a,b) => priority(b.week) - priority(a.week)).slice(0, 6).map((r) => ({
      week: r.week,
      id: r.id,
      t: r.title,
      from: r.date_from,
      to: r.date_to,
      hrs: r.hours_this_week,
      tot: r.total_hours_worked,
      ok: r.is_complete,
    }));

    const activeSummary = activeOpenReport
      ? {
          id: activeOpenReport.id,
          title: activeOpenReport.title,
          date_from: activeOpenReport.structured_data.date_from,
          date_to: activeOpenReport.structured_data.date_to,
          hours_this_week: activeOpenReport.structured_data.hours_this_week,
          total_hours_worked: activeOpenReport.structured_data.total_hours_worked,
          missing: activeOpenReport.status.missingEssential.map((m) => m.label),
        }
      : null;

    const systemPrompt = `You are Overall Accomplish AI — a helpful general assistant and OJT workspace helper.
Page: ${body.data.currentPath} | Today (Manila): ${getManilaTodayIso()} | User: ${user.email ?? ""} (${quotaBefore.isAdmin ? "Admin" : "Intern"})
Profile: ${compactJsonString(profile)}
OJT: ${completedHours}/${targetOjtHours}h (${Math.max(0, targetOjtHours - completedHours)}h left) | Break weeks: ${compactJsonString(holidayMondays, "[]")} | Calendar dates: ${compactJsonString(user.user_metadata.calendar_days.slice(0, 60), "[]")} | Next: ${compactJsonString(nextWeek)} | Template: ${tpl ? `${tpl.name}(${tpl.status})` : "none"}
Estimated finish: ${finishIso ?? "unknown"} | Missing week numbers: ${compactJsonString(missing.slice(0,60).map(w => w.weekNumber), "[]")}
Reports(${reportsSnapshot.length}): ${compactJsonString(compactReports, "[]")}${activeSummary ? `\nOpen: ${compactJsonString(activeSummary)}` : ""}

Rules:
1. Answer general coding/writing/math/study cleanly. Use snapshot strictly for workspace Qs; call tools when querying/editing reports, hours, holidays, or profile.
2. Charts -> \`\`\`chart JSON ({"type":"bar|line|area|pie|donut","title":"...","unit":"hrs","data":[{"label":"...","value":40}]}). Diagrams -> \`\`\`mermaid.
3. Export files -> \`\`\`file JSON ({"format":"docx|pdf|xlsx","filename":"...","title":"...","sections":[{"heading":"...","paragraphs":["..."],"bullets":["..."],"chart":{...},"mermaid":"..."}],"table":{"headers":[...],"rows":[...]}}).
4. Report fields: past-tense English tasks only, ALL CAPS names, Month Day Year dates.
5. Directness: Give direct answers with zero filler greetings, apologies, restating the question, or wrap-ups. Keep replies tight unless the user asks for code, charts, diagrams, or exported files.`;

    const recentMessages = body.data.messages.slice(-contextWindowSize);
    const attachWorkspaceTools = needsWorkspaceTools(recentMessages.slice(-4), body.data.currentPath) ||
      (isAdminUser(user) && /\b(interns?|team|workspace|approvals?|requests?|usage|members?|students?|staff)\b/i.test(recentMessages.at(-1)?.content ?? ""));
    const lastUserText = recentMessages[recentMessages.length - 1]?.content ?? "";
    const mightNeedWeb =
      body.data.webSearch ||
      /\b(?:latest|today|current|recent|news|weather|price|release|version|search web|look up|google)\b/i.test(
        lastUserText,
      );
    const wantsDetailedOutput =
      body.data.attachments.length > 0 ||
      body.data.images.length > 0 ||
      body.data.webSearch ||
      body.data.reasoningMode === "think" ||
      /\b(?:chart|graph|plot|mermaid|flowchart|diagram|pdf|docx|xlsx|excel|export|code|script|example|table|essay|letter|explain|how|why|compare|analyze|detail|breakdown)\b/i.test(
        lastUserText,
      );
    const maxReplyTokens = wantsDetailedOutput ? 1800 : 950;
    const maxCharsPerAttachment = Math.max(3000, Math.floor(9000 / Math.max(1, body.data.attachments.length)));
    const attachmentContext =
      body.data.attachments.length > 0
        ? `\n\n[ATTACHED FILES FROM USER]\n${body.data.attachments
            .map((a) => {
              const snippet =
                a.textContent.length > maxCharsPerAttachment
                  ? `${a.textContent.slice(0, maxCharsPerAttachment)}\n…[truncated]`
                  : a.textContent;
              return `--- File: ${a.name} ---\n${snippet}`;
            })
            .join("\n\n")}`
        : "";

    const loopMessages: GroqMessage[] = [
      { role: "system", content: systemPrompt },
      ...recentMessages.map((m, idx) => {
        const isLastUser = idx === recentMessages.length - 1 && m.role === "user";
        const text = isLastUser && attachmentContext ? `${m.content}${attachmentContext}` : m.content;
        if (isLastUser && body.data.images.length > 0) {
          return {
            role: "user" as const,
            content: [
              { type: "text" as const, text },
              ...body.data.images.map((img) => ({
                type: "image_url" as const,
                image_url: { url: img.dataUrl },
              })),
            ],
          };
        }
        return { role: m.role, content: text };
      }),
    ];

    const toolActions: string[] = [];
    let createdReportId: string | undefined;
    let updatedReport: { id: string; structuredData: ReportData; updatedAt: string } | undefined;
    let mutated = false;
    let usedModel = "";
    let usedProviderId: string | undefined;
    let forcedToolRetryUsed = false;
    let nextToolChoice: "auto" | "required" = "auto";

    mcpSession = await openAccomplishMcpSession({
      supabase,
      user,
      maxBulletsPerDay: aiSettings.maxBulletsPerDay,
      startIso,
      holidayMondays,
      defaultVerifier: profile?.default_verifier ?? "",
      toolActions,
      onGlobalMutate: (info) => {
        if (info.createdReportId) createdReportId = info.createdReportId;
        if (info.updatedReportId && info.updatedData && info.updatedAt) {
          updatedReport = { id: info.updatedReportId, structuredData: info.updatedData, updatedAt: info.updatedAt };
        }
        if (info.mutated) mutated = true;
      },
    });

    const stream = new ReadableStream<Uint8Array>({
      async start(controller) {
        let streamClosed = false;
        const sendEvent = (evt: Parameters<typeof encodeSseEvent>[0]) => {
          if (streamClosed || request.signal.aborted) return;
          try {
            controller.enqueue(encodeSseEvent(evt));
          } catch {
            streamClosed = true;
          }
        };

        try {
          const webSources: WebSearchSource[] = [];
          const appendSources = (items: WebSearchSource[]) => {
            for (const item of items) {
              if (!webSources.some((s) => s.url === item.url)) webSources.push(item);
            }
          };

          if (body.data.webSearch && lastUserText.trim()) {
            sendEvent({ type: "status", status: "Searching the web…" });
            const grounded = await runGeminiWebSearch(lastUserText, request.signal);
            if (grounded) {
              appendSources(grounded.sources);
              toolActions.push("Searched the web");
              sendEvent({ type: "tool_action", action: "Searched the web" });
              loopMessages.push({
                role: "system",
                content: `[LIVE WEB SEARCH RESULTS]\n${grounded.summary}\nSources:\n${grounded.sources
                  .map((s) => `- ${s.title}: ${s.url}`)
                  .join("\n")}\nUse these verified facts concisely in your direct answer.`,
              });
            }
          }

          sendEvent({ type: "status", status: body.data.reasoningMode === "think" ? "Thinking…" : "Responding…" });

          let thinkingTrace = "";
          const activeTools: GroqTool[] | undefined =
            attachWorkspaceTools || mightNeedWeb
              ? [
                  ...(attachWorkspaceTools ? mcpSession!.groqTools : []),
                  ...(mightNeedWeb ? [WEB_SEARCH_TOOL] : []),
                ]
              : undefined;

          for (let step = 0; step < 5; step++) {
            if (request.signal.aborted) return;
            let stepDraftContent = "";

            const answer = await groqChatWithToolsStream({
              messages: loopMessages,
              tools: activeTools,
              toolChoice: activeTools ? nextToolChoice : undefined,
              temperature: 0.3,
              maxTokens: maxReplyTokens,
              preferredModel: aiSettings.activeTextModel,
              continuation: usedModel ? { model: usedModel, providerId: usedProviderId } : undefined,
              reasoningEffort: body.data.reasoningMode === "think" ? "medium" : "low",
              signal: request.signal,
              personalGroq,
              localChatGptUserId,
              onStatus: (status) => sendEvent({ type: "status", status }),
              onThinkingDelta: (delta) => {
                thinkingTrace += delta;
                sendEvent({ type: "thinking", delta });
              },
              onContentDelta: (delta) => {
                stepDraftContent += delta;
                sendEvent({ type: "content", delta });
              },
              onResetDraft: () => {
                stepDraftContent = "";
                thinkingTrace = "";
                sendEvent({ type: "reset", content: "", thinking: "" });
              },
            }).catch((error: unknown) => {
              if (request.signal.aborted || !(mutated || toolActions.length > 0)) throw error;
              console.warn("[chat-global] Could not write a follow-up after tool actions.", error);
              sendEvent({ type: "reset", content: "", thinking: "" });
              return null;
            });
            if (!answer) break;
            const { completion, model } = answer;
            nextToolChoice = "auto";
            usedModel = model;
            usedProviderId = answer.providerId;

            const msg = completion.choices[0]?.message;
            if (!msg) break;

            const toolCalls = msg.tool_calls ?? [];
            if (toolCalls.length === 0) {
              const draftReply = stripThinkingTags(msg.content ?? stepDraftContent);
              if (attachWorkspaceTools && !mutated && !forcedToolRetryUsed && looksLikeUnappliedGlobalMutation(draftReply)) {
                forcedToolRetryUsed = true;
                sendEvent({ type: "reset", content: "" });
                sendEvent({ type: "status", status: "Applying workspace updates…" });
                loopMessages.push({ role: "assistant", content: draftReply });
                loopMessages.push({
                  role: "system",
                  content:
                    "You described creating or modifying Supabase data without calling an MCP tool. Call the appropriate MCP tool now before replying.",
                });
                nextToolChoice = "required";
                continue;
              }
              const reply = draftReply || "Done.";

              await recordTextPrompt(supabase, user.id, "chat_global", usedModel, Boolean(personalGroq));
              const quotaAfter = await getUserQuotaStatus(supabase, user.id, user.email);

              sendEvent({
                type: "done",
                payload: {
                  reply,
                  ...(thinkingTrace.trim() ? { thinking: thinkingTrace.trim() } : {}),
                  ...(webSources.length > 0 ? { sources: webSources } : {}),
                  toolActions: Array.from(new Set(toolActions)),
                  mcpToolsUsed: Array.from(new Set(mcpSession!.mcpToolsUsed)),
                  createdReportId,
                  updatedReport,
                  mutated,
                  model: usedModel,
                  quota: quotaAfter,
                },
              });
              return;
            }

            // Clear any pre-tool filler tokens before executing tools and streaming the final response
            if (stepDraftContent) {
              sendEvent({ type: "reset", content: "" });
            }

            loopMessages.push({
              role: "assistant",
              content: msg.content ?? "",
              tool_calls: toolCalls,
            });

            for (const tc of toolCalls) {
              sendEvent({ type: "status", status: friendlyToolStatus(tc.function.name) });
              let args: Record<string, unknown> = {};
              try {
                args = JSON.parse(tc.function.arguments || "{}") as Record<string, unknown>;
              } catch {
                args = {};
              }
              if (tc.function.name === "search_web") {
                const q = typeof args.query === "string" ? args.query : lastUserText;
                const res = await runGeminiWebSearch(q, request.signal);
                if (res) {
                  appendSources(res.sources);
                  if (!toolActions.includes("Searched the web")) {
                    toolActions.push("Searched the web");
                    sendEvent({ type: "tool_action", action: "Searched the web" });
                  }
                  loopMessages.push({
                    role: "tool",
                    tool_call_id: tc.id,
                    content: JSON.stringify({ summary: res.summary, sources: res.sources }),
                  });
                } else {
                  loopMessages.push({
                    role: "tool",
                    tool_call_id: tc.id,
                    content: JSON.stringify({ error: "Live web search requires a connected Gemini API key." }),
                  });
                }
                continue;
              }
              const beforeLen = toolActions.length;
              const previousUpdate = updatedReport;
              const toolContent = await mcpSession!.callTool(tc.function.name, args);
              if (updatedReport && updatedReport !== previousUpdate) {
                sendEvent({ type: "report_saved", report: updatedReport });
              }
              for (const action of toolActions.slice(beforeLen)) {
                sendEvent({ type: "tool_action", action });
              }
              loopMessages.push({
                role: "tool",
                tool_call_id: tc.id,
                content: toolContent,
              });
            }
            sendEvent({ type: "status", status: "Drafting reply…" });
          }

          await recordTextPrompt(supabase, user.id, "chat_global", usedModel || aiSettings.activeTextModel, Boolean(personalGroq));
          const quotaAfter = await getUserQuotaStatus(supabase, user.id, user.email);
          const fallbackReply =
            toolActions.length > 0
              ? `Done — ${Array.from(new Set(toolActions)).join(", ").toLowerCase()}.`
              : "Checked your workspace.";

          sendEvent({
            type: "done",
            payload: {
              reply: fallbackReply,
              ...(thinkingTrace.trim() ? { thinking: thinkingTrace.trim() } : {}),
              ...(webSources.length > 0 ? { sources: webSources } : {}),
              toolActions: Array.from(new Set(toolActions)),
              mcpToolsUsed: Array.from(new Set(mcpSession!.mcpToolsUsed)),
              createdReportId,
              updatedReport,
              mutated,
              model: usedModel || aiSettings.activeTextModel,
              quota: quotaAfter,
            },
          });
        } catch (err) {
          if (request.signal.aborted) return;
          console.error("[chat-global:stream]", err);
          const mapped = groqErrorResponse(err);
          sendEvent({
            type: "error",
            error: mapped.message,
            ...(mapped.retryAfterSeconds ? { retryAfterSeconds: mapped.retryAfterSeconds } : {}),
          });
        } finally {
          await mcpSession?.close();
          if (!streamClosed) {
            streamClosed = true;
            try {
              controller.close();
            } catch {
              // Ignore already closed stream
            }
          }
        }
      },
      async cancel() {
        await mcpSession?.close();
      },
    });

    return new Response(stream, { headers: sseResponseHeaders() });
  } catch (err) {
    await mcpSession?.close();
    console.error("[chat-global]", err);
    const mapped = groqErrorResponse(err);
    return NextResponse.json(
      {
        error: mapped.message,
        ...(mapped.retryAfterSeconds ? { retryAfterSeconds: mapped.retryAfterSeconds } : {}),
      },
      {
        status: mapped.status,
        ...(mapped.retryAfterSeconds ? { headers: { "Retry-After": String(mapped.retryAfterSeconds) } } : {}),
      },
    );
  }
}
