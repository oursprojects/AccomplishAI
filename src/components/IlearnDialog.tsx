"use client";

import { useEffect, useEffectEvent, useState } from "react";
import Link from "next/link";
import { saveAs } from "file-saver";
import {
  androidIlearnLink,
  courseLink,
  courseNamePart,
  ILEARN_COURSE,
  reportMonday,
  validCourseName,
  type IlearnCheck,
} from "@/lib/ilearn";
import { signInToIlearn } from "@/lib/ilearn-login";
import { isReportReady } from "@/lib/ojt-progress";
import type { ReportSummary } from "./HistoryClient";
import { Button } from "./ui/button";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter } from "./ui/dialog";
import { AppIcon } from "./icons/AppIcon";

const messages: Record<IlearnCheck["state"], string> = {
  ready: "Check the student, assignment and filename. Submitting sends the PDF for grading.",
  submitted: "iLearn confirmed this PDF was submitted for grading.",
  existing: "Already submitted on iLearn. No changes made.",
  draft: "An existing attempt is on iLearn. Open it to review the files.",
  savedDraft: "Saved as a draft. Finish submitting on iLearn.",
  manual: "This assignment requires a manual step or upload permission. Continue on iLearn.",
  verify: "Check the file and submission status on iLearn before trying again.",
};

const stateLabel: Record<IlearnCheck["state"], string> = {
  ready: "Ready to submit",
  submitted: "Submitted",
  existing: "Submitted",
  draft: "Existing attempt",
  savedDraft: "Draft saved",
  manual: "Action needed",
  verify: "Status uncertain",
};

function manilaTime(seconds: number) {
  return (
    new Date(seconds * 1000).toLocaleString("en-PH", {
      dateStyle: "medium",
      timeStyle: "short",
      timeZone: "Asia/Manila",
    }) + " Manila"
  );
}

function AssignmentReview({ result }: { result: IlearnCheck }) {
  const done = result.state === "submitted" || result.state === "existing";
  return (
    <section className="space-y-2 border-y border-line py-3 wrap-anywhere" aria-label="iLearn assignment">
      <div className="flex flex-wrap items-center justify-between gap-x-2 gap-y-1">
        <strong>{result.student}</strong>
        <span className={done ? "font-medium text-positive" : "font-medium text-brand-strong"}>
          {stateLabel[result.state]}
        </span>
      </div>
      <p>{result.title}</p>
      {result.due > 0 && <p className="text-xs text-secondary-ink">Due {manilaTime(result.due)}</p>}
      {result.files?.map((file, index) => (
        <div key={index} className="flex items-center gap-2">
          <AppIcon name="attach" className="size-4 shrink-0" />
          <span>
            {file.filename}
            {file.filesize != null && (
              <span className="text-secondary-ink"> · {Math.ceil(file.filesize / 1024)} KB</span>
            )}
          </span>
        </div>
      ))}
      {result.modified && (
        <p className="text-xs text-secondary-ink">Last updated on iLearn {manilaTime(result.modified)}</p>
      )}
      <p role="status">{messages[result.state]}</p>
    </section>
  );
}

async function requestIlearn(form: FormData) {
  const response = await fetch("/api/ilearn", {
    method: "POST",
    body: form,
    cache: "no-store",
    signal: AbortSignal.timeout(form.get("action") === "submit" ? 100000 : 45000),
  });
  const body = await response.json().catch(() => null);
  return {
    ok: response.ok,
    status: response.status,
    body: body as {
      result?: IlearnCheck;
      saved?: boolean;
      scheduling?: boolean;
      pending?: boolean;
      connected?: boolean;
      student?: string;
      error?: string;
    } | null,
  };
}

export function IlearnDialog({
  report,
  week,
  header,
  renderPdf,
  close,
}: {
  report: ReportSummary;
  week: number | null;
  header: string;
  renderPdf: () => Promise<ArrayBuffer>;
  close: () => void;
}) {
  const data = report.structured_data;
  const monday = reportMonday(data.date_from, data.date_to);
  const [name, setName] = useState(() => courseNamePart(data.intern_name_last_first || header));
  const [android, setAndroid] = useState(false);
  const [downloaded, setDownloaded] = useState("");
  const [saved, setSaved] = useState(false);
  const [scheduling, setScheduling] = useState(false);
  const [pending, setPending] = useState(false);
  const [at, setAt] = useState("");
  const [connected, setConnected] = useState(false);
  const [result, setResult] = useState<IlearnCheck | null>(null);
  const [busy, setBusy] = useState("Checking connection…");
  const [error, setError] = useState("");
  const [student, setStudent] = useState("");
  const [google, setGoogle] = useState(false);
  const [username, setUsername] = useState("");
  const [loginAvailable, setLoginAvailable] = useState(false);
  const fileName = "W" + week + "_" + name + ".pdf";
  const link = result
    ? "https://ilearn.downstreamtech.net/mod/assign/view.php?id=" + result.moduleId
    : week && monday
      ? courseLink(week, monday)
      : ILEARN_COURSE;
  const eligible = week && monday && isReportReady(data);
  const valid = validCourseName(name);

  async function run(
    action: "check" | "submit" | "schedule" | "download" | "disconnect",
    password?: string,
    opening = false,
  ) {
    if ((!opening && busy) || !week || !eligible) return;
    if ((action === "submit" || action === "schedule") && (pending || result?.state !== "ready")) return;
    setError("");
    const request = new FormData();
    request.set("action", action);
    request.set("reportId", report.id);
    request.set("revision", report.updated_at);
    request.set("week", String(week));
    request.set("name", name);

    let sending = false;
    try {
      if (action === "check" && !connected && !opening) {
        if (!loginAvailable || !window.isSecureContext) {
          setError("Use the secure AccomplishAI site to sign in, or open iLearn directly.");
          return;
        }
        setBusy("Signing in directly with iLearn…");
        const connect = new FormData();
        connect.set("action", "connect");
        connect.set("token", await signInToIlearn(username, password ?? ""));
        const login = await requestIlearn(connect);
        if (!login.ok || !login.body?.connected) {
          setError(login.body?.error ?? "Couldn’t connect your account. Open iLearn or try again.");
          return;
        }
        setStudent(login.body.student ?? "");
        setConnected(true);
        setUsername("");
      }
      if (action === "submit" || action === "schedule" || action === "download") {
        setBusy("Preparing PDF…");
        const pdf = new Blob([await renderPdf()], { type: "application/pdf" });
        if (action === "download") {
          saveAs(pdf, fileName);
          setDownloaded(fileName);
          return;
        }
        if (pdf.size > 4 * 1024 * 1024)
          throw new Error("This PDF exceeds 4 MB. Download it and submit on iLearn.");
        if (!result) return;
        request.set("pdf", pdf, fileName);
        request.set("confirm", "submit");
        request.set("assignmentId", String(result.assignmentId));
        request.set("moduleId", String(result.moduleId));
        request.set("studentId", String(result.studentId));
        if (action === "schedule") {
          request.set("approveSchedule", "yes");
          request.set("at", String(Date.parse(at)));
          request.set("due", String(result.due));
        }
        sending = true;
      }
      setBusy(
        action === "schedule"
          ? "Scheduling your report…"
          : sending
            ? "Submitting and checking the result…"
            : action === "disconnect"
              ? "Disconnecting…"
              : "Checking assignment…",
      );
      const { body, ok, status } = await requestIlearn(request);
      if (action === "disconnect") setStudent("");
      if (status === 403 || status === 401) setConnected(false);
      if (!ok || !body || (action !== "disconnect" && !body.result)) {
        setResult(null);
        setError(body?.error ?? "Couldn’t verify this request. Check your assignment on iLearn.");
        return;
      }
      setConnected(Boolean(body.connected));
      setPending(Boolean(body.pending));
      setResult(body.result ?? null);
    } catch (err) {
      if (sending || action === "check") setResult(null);
      setError(
        sending && action === "schedule"
          ? "Check your scheduled reports in iLearn before trying again."
          : sending
            ? messages.verify
            : err instanceof Error
              ? err.message
              : "Reconnect and try again.",
      );
    } finally {
      setBusy("");
    }
  }

  const checkOnOpen = useEffectEvent(() => run("check", undefined, true));

  useEffect(() => {
    let active = true;
    const request = new FormData();
    request.set("action", "session");
    requestIlearn(request)
      .then(async ({ body, ok }) => {
        if (active) {
          setLoginAvailable(ok && !!body);
          setScheduling(Boolean(body?.scheduling));
          setSaved(Boolean(body?.saved));
          setStudent(body?.student ?? "");
          setConnected(Boolean(body?.connected));
          setError(body?.error ?? "");
          if (ok && body?.connected) await checkOnOpen();
        }
      })
      .catch(() => {
        if (active) setError("Reconnect to check iLearn.");
      })
      .finally(() => {
        if (active) {
          setAndroid(/Android/i.test(navigator.userAgent));
          setBusy("");
        }
      });
    return () => {
      active = false;
    };
  }, []);

  const canClose = !busy || busy === "Checking connection…" || busy === "Checking assignment…";
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && canClose) close();
      }}
    >
      <DialogContent className="max-w-lg">
        <DialogHeader className="relative py-3 pr-14">
          <Button
            type="button"
            size="icon"
            variant="ghost"
            aria-label="Close iLearn dialog"
            className="absolute right-2 top-2 size-11"
            disabled={!canClose}
            onClick={close}
          >
            <AppIcon name="cancel" />
          </Button>
          <DialogTitle>Send to iLearn</DialogTitle>
          <p className="text-sm text-secondary-ink">On-the-Job Training · Course 407</p>
        </DialogHeader>
        <div className="space-y-3 px-5 text-sm">
          <div className="flex flex-wrap items-baseline gap-x-3 border-y border-line py-2">
            <strong>{week ? "Week " + week : report.title}</strong>
            <p className="text-secondary-ink">{[data.date_from, data.date_to].filter(Boolean).join(" – ")}</p>
          </div>
          {!eligible ? (
            <p role="status">
              {!week
                ? "Check your internship start date and report dates to identify this week."
                : !monday
                  ? "Use a start and end date in the same calendar week."
                  : "Add accomplishments and weekly hours before sending."}
            </p>
          ) : (
            <>
              {(!result || result.state === "ready") && (
                <>
                  <label className="block font-medium">
                    Your PDF filename
                    <span className="mt-1 flex items-center gap-1 rounded-md border border-control bg-white px-3 focus-within:ring-2 focus-within:ring-brand">
                      W{week}_
                      <input
                        className="chat-prompt min-w-0 flex-1 py-2 text-base"
                        aria-label="Surname and first name initials"
                        disabled={!!busy}
                        placeholder="FloresJC"
                        maxLength={79}
                        value={name}
                        onChange={(e) => setName(e.target.value)}
                      />
                      .pdf
                    </span>
                  </label>
                  <p className={valid ? "text-xs text-secondary-ink" : "text-xs text-danger"}>
                    Use your surname and first name initials, e.g. W{week}_FloresJC.pdf
                  </p>
                </>
              )}
              {!busy && !connected && loginAvailable && (
                <div className="space-y-3">
                  <div className="flex gap-4 border-b border-line" role="group" aria-label="Sign-in method">
                    {[false, true].map((useGoogle) => (
                      <button
                        key={String(useGoogle)}
                        type="button"
                        aria-pressed={google === useGoogle}
                        onClick={() => {
                          setGoogle(useGoogle);
                          setError("");
                        }}
                        className="inline-flex min-h-11 items-center gap-2 border-b-2 border-transparent font-medium text-secondary-ink aria-pressed:border-brand aria-pressed:text-brand-strong"
                      >
                        <AppIcon name={useGoogle ? "google" : "lock"} />
                        {useGoogle ? "Google" : "iLearn login"}
                      </button>
                    ))}
                  </div>
                  {google ? (
                    <div className="space-y-3">
                      <p className="text-secondary-ink">
                        Google signs you in on iLearn only. To submit manually, download the PDF and open{" "}
                        {link === ILEARN_COURSE
                          ? `the OJT course and find Week ${week}`
                          : `the Week ${week} assignment`}
                        . Choose Google on iLearn if prompted. Attach the PDF and submit it there.
                      </p>
                      {downloaded === fileName && (
                        <p className="wrap-anywhere text-xs text-secondary-ink" role="status">
                          Download requested for <strong>{fileName}</strong>. Check your downloads before attaching
                          it.
                        </p>
                      )}
                    </div>
                  ) : (
                    <form
                      method="post"
                      autoComplete="off"
                      className="space-y-3"
                      onSubmit={(event) => {
                        event.preventDefault();
                        const input =
                          event.currentTarget.querySelector<HTMLInputElement>('input[type="password"]');
                        if (!input || busy) return;
                        void run("check", input.value);
                        input.value = "";
                      }}
                    >
                      <label className="block font-medium">
                        iLearn username or email
                        <input
                          type="text"
                          required
                          autoCapitalize="none"
                          autoComplete="off"
                          spellCheck={false}
                          value={username}
                          onChange={(e) => setUsername(e.target.value)}
                          className="mt-1 min-h-11 w-full rounded-md border border-control px-3 text-base"
                        />
                      </label>
                      <label className="block font-medium">
                        iLearn password
                        <input
                          type="password"
                          required
                          autoComplete="off"
                          className="mt-1 min-h-11 w-full rounded-md border border-control px-3 text-base"
                        />
                      </label>
                      <p className="text-xs leading-relaxed text-secondary-ink">
                        Use your separate iLearn password only. Never enter your Google password here.
                      </p>
                      <Button type="submit" variant="accent" disabled={!username.trim()}>
                        Sign in and check assignment
                      </Button>
                      <p className="text-xs leading-relaxed text-secondary-ink">
                        Your password goes directly to iLearn. AccomplishAI encrypts the access token for up to 8
                        hours.
                      </p>
                    </form>
                  )}
                </div>
              )}
              {connected && (
                <div className="flex flex-wrap items-center justify-between gap-1">
                  <span className="text-positive wrap-anywhere">
                    {student && !result ? student : "iLearn connected"}
                  </span>
                  {saved ? (
                    <Link className="report-link-button" href="/ilearn">
                      Manage iLearn
                    </Link>
                  ) : (
                    <button
                      type="button"
                      disabled={!!busy}
                      className="report-link-button"
                      onClick={() => void run("disconnect")}
                    >
                      Disconnect
                    </button>
                  )}
                </div>
              )}
              {result && <AssignmentReview result={result} />}
              {busy ? (
                <p role="status">{busy}</p>
              ) : (
                connected && (
                  <div className="flex flex-wrap items-center gap-2">
                    {pending && (
                      <p role="status" className="text-positive">
                        Submission scheduled.{" "}
                        <Link className="underline" href="/ilearn">
                          Review or cancel
                        </Link>
                      </p>
                    )}
                    {!pending && result?.state === "ready" && (
                      <Button variant="accent" disabled={!valid} onClick={() => void run("submit")}>
                        <AppIcon name="send" /> Submit Week {week} for grading
                      </Button>
                    )}
                    <Button variant={result ? "ghost" : "accent"} onClick={() => void run("check")}>
                      {result ? "Refresh status" : "Check assignment"}
                    </Button>
                  </div>
                )
              )}
              {!busy && !pending && scheduling && result?.state === "ready" && (
                <details className="border-t border-line">
                  <summary className="cursor-pointer py-3 font-medium text-brand">Schedule for later</summary>
                  <p>
                    We’ll store this PDF encrypted and send it automatically at the next check after your chosen
                    time. Checks can be delayed. Choose at least one hour before the deadline.
                  </p>
                  <label className="block py-2">
                    Your device’s local time
                    <input
                      className="mt-1 block min-h-11 w-full min-w-0 rounded-md border border-control px-2"
                      type="datetime-local"
                      value={at}
                      onChange={(e) => setAt(e.target.value)}
                    />
                  </label>
                  <Button disabled={!valid || !at} onClick={() => void run("schedule")}>
                    Approve automatic submission
                  </Button>
                </details>
              )}
            </>
          )}
          {error && (
            <p role="alert" className="text-danger">
              {error}
            </p>
          )}
        </div>
        <DialogFooter className="mt-3 items-center justify-between border-t border-line py-3">
          {eligible && !busy && (
            <Button variant="outline" disabled={!valid} onClick={() => void run("download")}>
              <AppIcon name="pdf" /> Download PDF
            </Button>
          )}
          {android && !busy && (google || !loginAvailable || (result && result.state !== "ready")) && (
            <Button variant="accent" asChild>
              <a href={androidIlearnLink(link)} rel="noreferrer">
                <AppIcon name="external-link" /> Open in iLearn app
              </a>
            </Button>
          )}
          {result?.state !== "ready" && (
            <a className="report-link-button" href={link} target="_blank" rel="noreferrer">
              {android && google
                ? "Open in browser"
                : google && !connected
                  ? "Open iLearn"
                  : link === ILEARN_COURSE
                    ? "Open course"
                    : "Open assignment"}{" "}
              <AppIcon name="external-link" />
            </a>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
