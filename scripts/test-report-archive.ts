import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import PizZip from "pizzip";
import { renderSinglePageReportPdf } from "@/lib/docx/export-pdf";
import { fillTemplate } from "@/lib/docx/fill";
import { heuristicFields } from "@/lib/docx/mapping";
import { buildReportArchive } from "@/lib/docx/report-archive";
import { scanDocx } from "@/lib/docx/scanner";
import { tagDocx } from "@/lib/docx/tagger";

const reports = [
  { title: "Field log", structured_data: { office: "DNX", hours_this_week: "40" } },
  { title: "field log", structured_data: { office: "DNX", hours_this_week: "32" } },
  { title: "Field-log-2", structured_data: { office: "DNX", hours_this_week: "24" } },
];

test("Word archive includes every report and handles colliding names", async () => {
  const source = await readFile("templates/2026-Weekly-Accomplishment-Report.docx");
  const fields = heuristicFields(scanDocx(source).candidates);
  const tagged = tagDocx(source, fields);
  const progress: number[] = [];
  const archive = await buildReportArchive({
    reports,
    format: "docx",
    render: (report) => fillTemplate(tagged, report.structured_data, fields),
    onProgress: (count) => progress.push(count),
  });
  const zip = new PizZip(await archive.arrayBuffer());
  assert.deepEqual(Object.keys(zip.files), ["Field-log.docx", "field-log-2.docx", "Field-log-2-2.docx"]);
  for (const [index, entry] of Object.values(zip.files).entries()) {
    const document = new PizZip(entry.asUint8Array()).file("word/document.xml")?.asText();
    assert.ok(document?.includes(`>${reports[index].structured_data.hours_this_week}<`));
  }
  assert.deepEqual(progress, [1, 2, 3]);
});

test("PDF archive stores individual PDFs and can be canceled between reports", async () => {
  const render = (report: (typeof reports)[number]) => renderSinglePageReportPdf({
    data: report.structured_data,
    reportTitle: report.title,
  });
  const archive = await buildReportArchive({ reports, format: "pdf", render });
  const zip = new PizZip(await archive.arrayBuffer());
  assert.equal(Object.keys(zip.files).length, reports.length);
  for (const [name, entry] of Object.entries(zip.files)) {
    assert.ok(name.endsWith(".pdf"));
    assert.equal(String.fromCharCode(...entry.asUint8Array().slice(0, 5)), "%PDF-");
  }

  const controller = new AbortController();
  await assert.rejects(buildReportArchive({
    reports, format: "pdf", render, signal: controller.signal,
    onProgress: () => controller.abort(),
  }), { name: "AbortError" });
});
