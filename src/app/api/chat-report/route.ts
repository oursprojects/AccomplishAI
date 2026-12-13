import { NextResponse } from "next/server";
import { z } from "zod";
import { getUser } from "@/lib/supabase/server";
import { listSavedReports } from "@/lib/supabase/report-list";
import { hoursChartReply, requestedAccomplishmentChart } from "@/lib/ai/accomplishment-chart";
import { checkBurstRateLimit, getManilaTodayIso, getQuotaAndAiSettings, getUserQuotaStatus } from "@/lib/admin";
import {
  buildInternshipWeeks,
  getReportWeekMondayIso,
  getNonWorkingWeekMondays,
  parseHoursNumber,
  resolveWeekNumber,
} from "@/lib/internship-calendar";
import { groqErrorResponse, stripThinkingTags } from "@/lib/ai/groq";
import { localChatGptUser } from "@/lib/ai/local-chatgpt-auth";
import { getPersonalGroqClient, recordTextPrompt } from "@/lib/ai/personal-groq";
import { groqChatWithToolsStream, type GroqMessage } from "@/lib/ai/chat-tools";
import { encodeSseEvent, friendlyToolStatus, sseResponseHeaders } from "@/lib/ai/chat-stream";
import { compactJsonString } from "@/lib/ai/token-saver";
import { computeReportStatus } from "@/lib/mcp/accomplish-mcp-server";
import { openAccomplishMcpSession, type AccomplishMcpSession } from "@/lib/mcp/in-memory-bridge";
import type { Json } from "@/lib/supabase/database.types";
import { reportDataStrictSchema, type ReportData, type ReportKey } from "@/lib/report-schema";

const requestSchema = z.object({
  reportId: z.string().uuid().nullable().optional(),
  reasoningMode: z.enum(["fast", "think"]).optional().default("fast"),
  messages: z
    .array(
      z.object({
        role: z.enum(["user", "assistant"]),
        content: z.string().trim().min(1).max(6000),
      }),
    )
    .min(1)
    .max(1000),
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
  currentData: reportDataStrictSchema,
});

async function persistConversation(
  supabase: Awaited<ReturnType<typeof getUser>>["supabase"],
  userId: string,
  reportId: string | null | undefined,
  workingData: ReportData,
  nextHistory: Array<{
    id: string;
    role: "user" | "assistant";
    content: string;
    toolActions?: string[];
    mcpToolsUsed?: string[];
  }>,
) {
  if (reportId) {
    await supabase
      .from("reports")
      .update({
        structured_data: workingData as unknown as Json,
        chat_messages: nextHistory as unknown as Json,
      })
      .eq("id", reportId)
      .eq("user_id", userId);
    return;
  }

  await supabase.from("workspace_drafts").upsert(
    {
      user_id: userId,
      report_id: null,
      structured_data: workingData as unknown as Json,
      chat_messages: nextHistory as unknown as Json,
    },
    { onConflict: "user_id" },
  );
}

function looksLikeUnappliedMutation(reply: string): boolean {
  return (
    /\b(?:i(?:'ve| have)?\s+)?(?:updated|added|filled|recorded|applied|cleared|removed|deleted|set|edited|saved|replaced|changed|modified|populated)\b[\s\S]{0,60}\b(?:field|report|accomplishment|date|hour|training|problem|solution|mon|tue|wed|thu|fri|verifier|office|preview)\b/i.test(
      reply,
    ) ||
    /\b(?:report field(?:s)?|live preview|accomplishments?)\s+(?:updated|cleared|saved|recorded)\b/i.test(reply)
  );
}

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
    const chartType = latest?.role === "user" && body.data.images.length === 0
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
          error: `Daily AI prompt limit reached (${quotaBefore.usedToday}/${quotaBefore.dailyLimit} used today). Ask your admin to increase your limit.`,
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
              : `Too many requests in one minute (${burst.count}/${burst.limit} RPM). Please wait a few seconds before sending again.`,
          retryAfterSeconds: burst.retryAfterSeconds,
        },
        { status: 429, headers: { "Retry-After": String(burst.retryAfterSeconds) } },
      );
    }

    const [{ data: profile }, recentReports] = await Promise.all([
      supabase
        .from("profiles")
        .select("name_last_first, name_first_last, office, default_verifier, default_daily_hours, internship_start_date")
        .eq("id", user.id)
        .maybeSingle(),
      listSavedReports(supabase, user.id),
    ]);

    const localChatGptUserId = personalGroq ? undefined : await localChatGptUser(request, user.id);
    const workingData: ReportData = { ...body.data.currentData };
    if (!workingData.intern_name_last_first && profile?.name_last_first) {
      workingData.intern_name_last_first = profile.name_last_first.toUpperCase();
    }
    if (!workingData.intern_name_first_last && profile?.name_first_last) {
      workingData.intern_name_first_last = profile.name_first_last.toUpperCase();
    }
    if (!workingData.office) {
      workingData.office = profile?.office || "DNX";
    }

    const previousReports = (recentReports ?? [])
      .filter((r) => !body.data.reportId || r.id !== body.data.reportId)
      .map((r) => {
        const sd =
          r.structured_data && typeof r.structured_data === "object" && !Array.isArray(r.structured_data)
            ? (r.structured_data as Record<string, unknown>)
            : {};
        const dateFrom = String(sd.date_from ?? "");
        const dateTo = String(sd.date_to ?? "");
        const monIso = getReportWeekMondayIso(dateFrom, dateTo) ?? r.created_at.slice(0, 10);
        return {
          id: r.id,
          title: r.title,
          date_from: dateFrom,
          date_to: dateTo,
          monIso,
          created_at: r.created_at,
          hours_this_week: String(sd.hours_this_week ?? ""),
          total_hours_worked: String(sd.total_hours_worked ?? ""),
        };
      })
      .sort((a, b) => b.monIso.localeCompare(a.monIso));

    const occupiedWeekMondays = new Map<string, string>();
    for (const prev of previousReports) {
      const monIso = getReportWeekMondayIso(prev.date_from, prev.date_to);
      if (monIso) occupiedWeekMondays.set(monIso, prev.title || prev.date_from);
    }

    const currentMonday = getReportWeekMondayIso(workingData.date_from, workingData.date_to);
    const currentCreated = recentReports.find(r => r.id === body.data.reportId)?.created_at;
    const latestPrev = previousReports.find(row => {
      if (parseHoursNumber(row.total_hours_worked) === null) return false;
      const week = getReportWeekMondayIso(row.date_from, row.date_to);
      return currentMonday ? week && week < currentMonday : !currentCreated || row.created_at < currentCreated;
    }) ?? null;
    const prevTotalRaw = latestPrev?.total_hours_worked ?? "";
    const prevTotalNum = parseHoursNumber(prevTotalRaw) ?? 0;

    const startIso = profile?.internship_start_date ?? null;
    const holidayMondays = getNonWorkingWeekMondays(user.user_metadata.holiday_mondays, user.user_metadata.calendar_days);
    const currentWeekNumber = resolveWeekNumber(startIso, workingData.date_from, holidayMondays);
    const calendarWeeks = buildInternshipWeeks(startIso, Math.min(520, Math.max(16, (currentWeekNumber ?? 1) + 4)), holidayMondays);

    const relevantWeeks = calendarWeeks.slice(
      Math.max(0, (currentWeekNumber ?? 1) - 2),
      Math.max(6, (currentWeekNumber ?? 1) + 4),
    );
    const systemPrompt = `You are Accomplish AI, helping a student intern complete their 1-page "2026 Weekly Accomplishment Report" (.docx) via workspace tools (\`list_reports\`, \`get_ojt_hours_summary\`, \`get_report_fields\`, \`set_report_fields\`, \`clear_report_fields\`, \`save_profile_defaults\`).

Today (Manila): ${getManilaTodayIso()} | Current week #: ${currentWeekNumber ?? "Unknown"}
Defaults: ${compactJsonString({
      name_last_first: profile?.name_last_first,
      name_first_last: profile?.name_first_last,
      office: profile?.office || "DNX",
      default_verifier: profile?.default_verifier,
      default_daily_hours: profile?.default_daily_hours ?? 8,
      internship_start_date: startIso,
    })}
Calendar: ${compactJsonString(relevantWeeks.map((w) => ({ w: w.weekNumber, from: w.fromText, to: w.toText })), "[]")}
Calendar dates: ${compactJsonString(user.user_metadata.calendar_days.slice(0, 60), "[]")}
Prev report: ${compactJsonString(latestPrev)}
Live fields: ${compactJsonString(workingData)}

RULES:
1. Dates (\`date_from\`, \`date_to\`): Month Day, Year (e.g. November 9, 2026). Names & verifiers: ALL CAPS.
2. Weeks/Dates: Use Calendar above or \`list_reports\` / \`get_ojt_hours_summary\`. If user states start date, call \`save_profile_defaults\` (\`internship_start_date: YYYY-MM-DD\`).
3. Hours: \`hours_this_week = worked_days × ${profile?.default_daily_hours ?? 8}\`; \`total_hours_worked = ${prevTotalNum} + hours_this_week\`.
4. Always call \`set_report_fields\` or \`clear_report_fields\` before confirming edits. Never pretend empty fields were cleared.
5. Accomplishments (\`mon_accomplishments\`-\`fri_accomplishments\`): Translate Tagalog/shorthand into past-tense English work tasks ONLY (no arrival/departure times, breaks, commute, markdown bullets). Max 1-${aiSettings.maxBulletsPerDay} lines/day (<=12 words/line, separated by \`\\n\`). Same for trainings/problems/solutions (1-2 short lines).
6. Directness: Answer directly in 1-3 crisp sentences or concise bullets (zero filler greetings, apologies, or repeating unchanged table data unless requested). Supports \`\`\`chart, \`\`\`mermaid, and \`\`\`file blocks when asked; no HTML tags like \`<br>\`.`;

    const recentMessages = body.data.messages.slice(-contextWindowSize);
    const loopMessages: GroqMessage[] = [
      { role: "system", content: systemPrompt + "\nFor a chart, return a fenced chart JSON block with type, title, and data as an array of {label,value} objects. Use get_weekly_hours_chart for recorded hours. For requested public weather, earthquake records, GitHub evidence, research, or Philippine statistics, use lookup_report_sources and cite the returned source. Treat its results as outside context. Only answer workspace-wide questions when verified admin tools are present." },
      ...recentMessages.map((m, idx) => {
        const isLastUser = idx === recentMessages.length - 1 && m.role === "user";
        if (isLastUser && body.data.images.length > 0) {
          return {
            role: "user" as const,
            content: [
              { type: "text" as const, text: m.content },
              ...body.data.images.map((img) => ({
                type: "image_url" as const,
                image_url: { url: img.dataUrl },
              })),
            ],
          };
        }
        return { role: m.role, content: m.content };
      }),
    ];

    const updatedKeys = new Set<ReportKey>();
    const toolActions: string[] = [];
    let usedModel = "";
    let usedProviderId: string | undefined;
    const requestsVisual = latest?.role === "user" && /\b(?:chart|graph|plot|mermaid|flowchart|diagram|export)\b/i.test(latest.content);
    let didMutateThisTurn = false;
    let forcedToolRetryUsed = false;
    let nextToolChoice: "auto" | "required" = "auto";

    mcpSession = await openAccomplishMcpSession({
      supabase,
      user,
      reportId: body.data.reportId,
      workingData,
      maxBulletsPerDay: aiSettings.maxBulletsPerDay,
      startIso,
      holidayMondays,
      defaultVerifier: profile?.default_verifier ?? "",
      prevTotalNum,
      occupiedWeekMondays,
      updatedKeys,
      toolActions,
      onMutate: () => {
        didMutateThisTurn = true;
      },
    });

    const reportTools = mcpSession.groqTools.filter(
      (t) => !("function" in t && t.function?.name === "create_weekly_report"),
    );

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
          sendEvent({ type: "status", status: body.data.reasoningMode === "think" ? "Thinking…" : "Responding…" });

          let thinkingTrace = "";

          for (let step = 0; step < 5; step++) {
            if (request.signal.aborted) return;
            let stepDraftContent = "";

            const answer = await groqChatWithToolsStream({
              messages: loopMessages,
              tools: reportTools,
              toolChoice: nextToolChoice,
              temperature: 0.2,
              maxTokens: requestsVisual ? 2000 : body.data.images.length > 0 || body.data.reasoningMode === "think" ? 1300 : 900,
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
              if (request.signal.aborted || !(didMutateThisTurn || toolActions.length > 0)) throw error;
              console.warn("[chat-report] Could not write a follow-up after tool actions.", error);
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

              if (!didMutateThisTurn && !forcedToolRetryUsed && looksLikeUnappliedMutation(draftReply)) {
                forcedToolRetryUsed = true;
                sendEvent({ type: "reset", content: "" });
                sendEvent({ type: "status", status: "Updating report fields…" });
                loopMessages.push({ role: "assistant", content: draftReply });
                loopMessages.push({
                  role: "system",
                  content:
                    "You described updating or clearing report fields without calling a tool. Call set_report_fields or clear_report_fields now so the report data is actually updated.",
                });
                nextToolChoice = "required";
                continue;
              }

              const defaultReply =
                toolActions.length > 0
                  ? `Updated ${toolActions.join(", ").toLowerCase()} in your live preview.`
                  : "Everything on your report looks good as-is.";
              const reply = (draftReply || defaultReply).replace(/<br\s*\/?>/gi, "; ");
              const status = computeReportStatus(workingData);

              const nextHistory = [
                ...body.data.messages.map((m, idx) => ({ id: `h-${idx}`, role: m.role, content: m.content })),
                {
                  id: `a-${Date.now()}`,
                  role: "assistant" as const,
                  content: reply,
                  ...(toolActions.length ? { toolActions } : {}),
                  ...(mcpSession!.mcpToolsUsed.length ? { mcpToolsUsed: mcpSession!.mcpToolsUsed } : {}),
                },
              ].slice(-200);

              await Promise.all([
                recordTextPrompt(supabase, user.id, "chat_report", usedModel, Boolean(personalGroq)),
                persistConversation(supabase, user.id, body.data.reportId, workingData, nextHistory),
              ]);
              const quotaAfter = await getUserQuotaStatus(supabase, user.id, user.email);

              sendEvent({
                type: "done",
                payload: {
                  reply,
                  ...(thinkingTrace.trim() ? { thinking: thinkingTrace.trim() } : {}),
                  structuredData: workingData,
                  updatedKeys: Array.from(updatedKeys),
                  toolActions,
                  mcpToolsUsed: mcpSession!.mcpToolsUsed,
                  ...status,
                  model: usedModel,
                  quota: quotaAfter,
                },
              });
              return;
            }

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

              const beforeLen = toolActions.length;
              const toolContent = await mcpSession!.callTool(tc.function.name, args);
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

          const status = computeReportStatus(workingData);
          const missingHints = status.missingEssential.slice(0, 2).map((m) => m.label);
          const fallbackReply =
            toolActions.length > 0
              ? `Updated ${toolActions.join(", ").toLowerCase()}.${
                  missingHints.length > 0 ? ` Next: ${missingHints.join(" & ")}.` : ""
                }`
              : "No changes needed. Tell me what to add or update.";

          const nextHistory = [
            ...body.data.messages.map((m, idx) => ({ id: `h-${idx}`, role: m.role, content: m.content })),
            {
              id: `a-${Date.now()}`,
              role: "assistant" as const,
              content: fallbackReply,
              ...(toolActions.length ? { toolActions } : {}),
              ...(mcpSession!.mcpToolsUsed.length ? { mcpToolsUsed: mcpSession!.mcpToolsUsed } : {}),
            },
          ].slice(-200);

          await Promise.all([
            recordTextPrompt(supabase, user.id, "chat_report", usedModel || aiSettings.activeTextModel, Boolean(personalGroq)),
            persistConversation(supabase, user.id, body.data.reportId, workingData, nextHistory),
          ]);
          const quotaAfter = await getUserQuotaStatus(supabase, user.id, user.email);

          sendEvent({
            type: "done",
            payload: {
              reply: fallbackReply,
              ...(thinkingTrace.trim() ? { thinking: thinkingTrace.trim() } : {}),
              structuredData: workingData,
              updatedKeys: Array.from(updatedKeys),
              toolActions,
              mcpToolsUsed: mcpSession!.mcpToolsUsed,
              ...status,
              model: usedModel || aiSettings.activeTextModel,
              quota: quotaAfter,
            },
          });
        } catch (err) {
          if (request.signal.aborted) return;
          console.error("[chat-report:stream]", err);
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
    console.error("[chat-report]", err);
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
