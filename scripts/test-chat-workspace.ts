import test from "node:test";
import assert from "node:assert/strict";
import { consumeChatSseStream, encodeSseEvent } from "../src/lib/ai/chat-stream";
import { hoursChartReply, requestedAccomplishmentChart } from "../src/lib/ai/accomplishment-chart";
import { applySavedReport, mergeSavedFields } from "../src/lib/report-updates";
import { needsWorkspaceTools } from "../src/lib/ai/token-saver";
import { emptyReport } from "../src/lib/report-schema";

test("workspace suggestions involving multiple weeks activate report tools", () => {
  for (const content of ["Find missing weeks in my reports", "Summarize the skills I practiced across my reports"]) {
    assert.ok(needsWorkspaceTools([{role: "user", content}], "/dashboard"));
  }
});

test("each confirmed week appears before the final reply, even if streaming ends with an error", async () => {
  let rows = ["a", "b"].map(id => ({id, structured_data: emptyReport(), updated_at: "2026-12-10"}));
  const chunks = new ReadableStream<Uint8Array>({
    start(controller) {
      for (const [id, hours, date] of [["a","20","12"], ["b","32","12"], ["a","5","11"]]) {
        const event = encodeSseEvent({type:"report_saved", report:{
          id, structuredData:{...emptyReport(), hours_this_week:hours}, updatedAt:"2026-12-" + date,
        }});
        controller.enqueue(event.slice(0, 20));
        controller.enqueue(event.slice(20));
      }
      controller.enqueue(encodeSseEvent({type:"error", error:"stream interrupted"}));
      controller.close();
    }
  });
  await assert.rejects(consumeChatSseStream(new Response(chunks), {
    onReportSaved(update) { rows = applySavedReport(rows, update); },
  }), /stream interrupted/);
  assert.deepEqual(rows.map(row => row.structured_data.hours_this_week), ["20","32"]);
});

test("new assistant fields merge without overwriting a local edit", () => {
  const saved = emptyReport();
  const draft = {...saved, mon_accomplishments:"Local notes"};
  const incoming = {...saved, hours_this_week:"32"};
  const merged = mergeSavedFields(saved, draft, incoming);
  assert.equal(merged.conflict, false);
  assert.equal(merged.data.mon_accomplishments, "Local notes");
  assert.equal(merged.data.hours_this_week, "32");
  const conflict = mergeSavedFields(saved, draft, {...incoming, mon_accomplishments:"Remote notes"});
  assert.equal(conflict.conflict, true);
  assert.equal(conflict.data.mon_accomplishments, "Local notes");
});

test("cumulative chart includes earlier saved weeks beyond the visible range", () => {
  const reports = Array.from({length:25}, (_,i) => ({
    title: "Week " + (i+1), structured_data:{hours_this_week:"8"}, created_at:new Date(2026, 0, 1+i*7).toISOString()
  }));
  const reply = hoursChartReply(reports, "line", "Plot weekly and cumulative hours");
  const chart = JSON.parse(reply.split("\n")[3]);
  assert.equal(chart.labels[0], "Week 2");
  assert.equal(chart.series[0].values[0], 8);
  assert.equal(chart.series[1].values[0], 16);
  assert.equal(chart.series[1].values.at(-1), 200);
  assert.equal(requestedAccomplishmentChart("update week 2 and chart my hours"), null);
  assert.equal(requestedAccomplishmentChart("pie chart of my weekly hours"), "pie");
});
