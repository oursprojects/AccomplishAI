"use client";

import Link from "next/link";
import { useEffect, useEffectEvent, useState } from "react";
import { IlearnMobileLogin } from "./IlearnMobileLogin";
import { IlearnBrowser } from "./IlearnBrowser";
import { CourseList, UpdateList } from "./IlearnLists";
import { changesSince, type Changes } from "@/lib/ilearn-activity";
import { matchesCourseWeek } from "@/lib/ilearn";
import { SCHOOL, manilaDate, type HubStatus, type Details } from "@/lib/ilearn-hub";
import { signInToIlearn } from "@/lib/ilearn-login";
import { AppIcon } from "./icons/AppIcon";
import { Button } from "./ui/button";

const field = "block min-h-11 w-full min-w-0 rounded-ui border border-control bg-white px-3 text-base";
const link = "inline-flex min-h-11 items-center gap-1 font-semibold text-brand underline-offset-4 hover:underline";
const label = {
  submitted: "Submitted",
  missing: "Not submitted",
  draft: "Draft",
  closed: "Closed",
  unknown: "Check on iLearn",
};
type Material = { id: number; title: string; type: string; url: string };
type Report = { id: string; week: number; monday: string };

async function api<T>(action: string, fields: Record<string, unknown> = {}): Promise<T> {
  const request = await fetch("/api/ilearn/hub", {
    method: "POST",
    cache: "no-store",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ action, ...fields }),
    signal: AbortSignal.timeout(60000),
  });
  const result = await request.json().catch(() => null);
  if (!request.ok || !result) throw new Error(result?.error ?? "iLearn is unavailable. Refresh to try again.");
  return result;
}

async function subscribe(key: string) {
  if (!("PushManager" in window) || !("Notification" in window) || !("serviceWorker" in navigator))
    throw new Error(
      "Use a browser with Web Push. On iPhone, add AccomplishAI to the Home Screen and open it there.",
    );
  if ((await Notification.requestPermission()) !== "granted")
    throw new Error("Allow notifications in your browser settings and try again.");
  await navigator.serviceWorker.register("/sw.js", { scope: "/" });
  const registration = await navigator.serviceWorker.ready;
  const bytes = Uint8Array.from(atob(key.replaceAll("-", "+").replaceAll("_", "/")), (c) => c.charCodeAt(0));
  const existing = await registration.pushManager.getSubscription();
  if (existing) await existing.unsubscribe();
  const phone = await registration.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: bytes });
  try {
    await api("subscribe", { phone: phone.toJSON() });
  } catch (error) {
    await phone.unsubscribe();
    throw error;
  }
}

const schoolPages = [
  { title: "My courses", path: "/my/courses.php", icon: "checklist" },
  { title: "Dashboard and deadlines", path: "/my/", icon: "calendar" },
  { title: "Notifications", path: "/message/output/popup/notifications.php", icon: "history" },
] as const;

function DirectIlearn() {
  return (
    <nav aria-label="Open on iLearn" className="max-w-2xl border-t border-line pt-5">
      <h2 className="flex items-center gap-2 text-lg font-semibold">
        <AppIcon name="google" /> Open iLearn on this device
      </h2>
      <p className="mt-1 text-secondary-ink">
        Choose a page, then sign in with Google on iLearn if asked. Each link opens a new tab.
      </p>
      <ul className="mt-4 divide-y divide-line border-y border-line">
        {schoolPages.map(({ title, path, icon }) => (
          <li key={path}>
            <a
              className="flex min-h-14 items-center gap-3 py-3 font-semibold text-brand hover:underline"
              href={SCHOOL + path}
              target="_blank"
              rel="noopener noreferrer"
            >
              <AppIcon name={icon} />
              {title}
              <AppIcon name="external-link" className="ml-auto text-secondary-ink" />
            </a>
          </li>
        ))}
      </ul>
      <p className="mt-3 text-secondary-ink">
        No Browserbase account or browser minutes needed. Your courses stay on iLearn.
      </p>
    </nav>
  );
}

export function IlearnHub({ reports, browserMode }: { reports: Report[]; browserMode?: "ready" | "setup" | "saved" }) {
  const [importing, setImporting] = useState(false);
  const [previous, setPrevious] = useState<HubStatus>();
  const [hub, setHub] = useState<HubStatus>();
  const [busy, setBusy] = useState("Checking your connection…");
  const [error, setError] = useState("");
  const [calendar, setCalendar] = useState(true);
  const [course, setCourse] = useState("");
  const [query, setQuery] = useState("");
  const [section, setSection] = useState("Upcoming");
  const [details, setDetails] = useState<Record<string, Details>>({});
  const [filter, setFilter] = useState("");
  const [resources, setResources] = useState<Material[]>();
  const [now, setNow] = useState(0);
  const [confirm, setConfirm] = useState(false);

  const [view, setView] = useState<"Courses" | "Agenda" | "Updates">("Courses");
  const [changes, setChanges] = useState<Changes>({});
  const [refreshed, setRefreshed] = useState(0);

  function reset(next: HubStatus, background = false) {
    const timestamp = Math.floor(Date.now() / 1000);
    setNow(timestamp);
    setRefreshed(timestamp);
    if (
      next.source &&
      next.connection &&
      next.connection === hub?.connection &&
      next.source === hub.source &&
      hub.data
    ) {
      const old = hub.data;
      if (next.data) {
        const current = next.data;
        setChanges((prev) => changesSince(old, current, prev, timestamp));
        if (course && !current.courses.some((c) => c.id === course)) setCourse("");
        if (!background) {
          setDetails({});
          setResources(undefined);
        }
      }
      setHub(next);
      return;
    }
    setHub(next);
    setView("Courses");
    setChanges({});
    setCourse("");
    setQuery("");
    setDetails({});
    setFilter("");
    setSection("Upcoming");
    setResources(undefined);
    setConfirm(false);
  }
  const initialLoad = useEffectEvent((next: HubStatus) => reset(next));
  useEffect(() => {
    let active = true;
    api<HubStatus>("load")
      .then((next) => {
        if (active) initialLoad(next);
      })
      .catch(() => {
        if (active) setError("Can’t reach iLearn. Check your connection and refresh.");
      })
      .finally(() => {
        if (active) setBusy("");
      });
    return () => {
      active = false;
    };
  }, []);
  async function run(message: string, task: () => Promise<void>) {
    if (busy) return;
    setBusy(message);
    setError("");
    try {
      await task();
    } catch (e) {
      setError(
        !navigator.onLine
          ? "You’re offline. Reconnect and try again."
          : e instanceof Error
            ? e.message
            : "Try again in a moment.",
      );
    } finally {
      setBusy("");
    }
  }

  const refreshFromAlert = useEffectEvent((force: boolean) => {
    if (!hub?.source || hub.source === "browser" || importing || busy || confirm || document.hidden) return;
    if (!force && Date.now() / 1000 - refreshed < 60) return;
    void run("Refreshing courses…", async () => reset(await api("load"), true));
  });
  useEffect(() => {
    function message(e: MessageEvent) {
      if (e.data?.type === "ilearn-update") refreshFromAlert(true);
    }
    function visible() {
      refreshFromAlert(false);
    }
    const timer = window.setInterval(
      () => {
        if (!document.hidden) {
          setNow(Date.now() / 1000);
          refreshFromAlert(false);
        }
      },
      5 * 60 * 1000,
    );
    document.addEventListener("visibilitychange", visible);
    navigator.serviceWorker?.addEventListener("message", message);
    return () => {
      clearInterval(timer);
      document.removeEventListener("visibilitychange", visible);
      navigator.serviceWorker?.removeEventListener("message", message);
    };
  }, []);

  function openAgenda(id: string, title = "") {
    setView("Agenda");
    setCourse(id);
    setResources(undefined);
    setFilter("");
    setSection("All");
    setQuery(title);
  }

  const data = hub?.data;
  const rows = (data?.items ?? [])
    .filter((a) => (!course || a.course === course) && a.title.toLowerCase().includes(query.trim().toLowerCase()))
    .map((a) => ({ ...a, due: details[a.id]?.due || a.due }));
  const items = rows
    .filter((a) => !filter || (details[a.id]?.state ?? "unchecked") === filter)
    .filter((a) => section === "All" || (section === "Upcoming" ? !a.due || a.due >= now : a.due && a.due < now))
    .sort((a, b) => (section === "Past" ? b.due - a.due : (a.due || Infinity) - (b.due || Infinity)));
  const account = hub?.source === "account";
  const temporary = hub?.source === "browser";
  return (
    <div className="mx-auto max-w-6xl space-y-5 px-4 py-6 text-sm wrap-anywhere sm:px-8 sm:py-9">
      <header className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-3xl font-bold tracking-tight sm:text-4xl">iLearn</h1>
          <p className="mt-1 text-secondary-ink">
            {data?.student ?? "Courses, deadlines and updates"}
            {data && " · Refreshed " + manilaDate(refreshed) + " Manila"}
          </p>
        </div>
        {!temporary && (hub?.source || !hub) ? (
          <Button
            variant="outline"
            disabled={!!busy || importing}
            onClick={() => run("Refreshing courses…", async () => reset(await api("load")))}
          >
            <AppIcon name="refresh" /> Refresh
          </Button>
        ) : null}
      </header>
      {hub && !hub.source && !importing && <IlearnMobileLogin />}
      {!hub?.source && !importing && (
        <details>
          <summary className="min-h-11 cursor-pointer py-3 font-semibold text-brand">Open pages on iLearn</summary>
          <DirectIlearn />
        </details>
      )}
      {busy && (
        <p role="status" className="border-l-2 border-brand pl-3">
          {busy}
        </p>
      )}
      {(error || hub?.problem) && (
        <p role="alert" className="bg-warning-soft p-3 text-warning">
          {error || hub?.problem}
        </p>
      )}
      {browserMode && (
        <IlearnBrowser
          mode={browserMode}
          disabled={!!busy}
          imported={temporary}
          onActive={setImporting}
          onClear={() => {
            reset(previous ?? { alerts: false, key: "" });
            setPrevious(undefined);
            setError("");
          }}
          onImport={(result) => {
            if (!temporary) setPrevious(hub);
            setError("");
            reset({ source: "browser", connection: crypto.randomUUID(), alerts: false, key: "", data: result });
          }}
        />
      )}
      {hub && !hub.source && !importing && (
        <details className="group">
          <summary className="min-h-11 cursor-pointer py-3 font-semibold text-brand">
            Import with a calendar or school account
          </summary>
          <div className="grid gap-6 border-t border-line pt-6 md:grid-cols-[minmax(0,28rem)_1fr] md:gap-12">
            <section>
              <h2 className="text-xl font-semibold">Connect your courses</h2>
              <div className="mb-4 mt-2 flex gap-5 border-b border-line">
                {[true, false].map((c) => (
                  <button
                    key={String(c)}
                    disabled={!!busy}
                    aria-pressed={calendar === c}
                    className="flex min-h-12 items-center gap-2 border-b-2 border-transparent font-semibold aria-pressed:border-brand aria-pressed:text-brand"
                    onClick={() => {
                      setCalendar(c);
                      setError("");
                    }}
                  >
                    <AppIcon name={c ? "calendar" : "lock"} />
                    {c ? "Calendar link" : "iLearn login"}
                  </button>
                ))}
              </div>
              <form
                key={String(calendar)}
                className="space-y-4"
                method="post"
                autoComplete="off"
                onSubmit={(e) => {
                  e.preventDefault();
                  const form = e.currentTarget;
                  const input = new FormData(form);
                  void run("Connecting to iLearn…", async () => {
                    const value = calendar
                      ? String(input.get("url"))
                      : await signInToIlearn(String(input.get("username")), String(input.get("password")));
                    reset(await api("connect", { kind: calendar ? "calendar" : "account", value }));
                  });
                  form.reset();
                }}
              >
                {calendar ? (
                  <>
                    <p>
                      Sign in on the school site, then share your iLearn calendar once to see dates and updates
                      here.
                    </p>
                    <Button asChild>
                      <a target="_blank" rel="noreferrer" href={SCHOOL + "/calendar/export.php"}>
                        Open iLearn calendar export <AppIcon name="external-link" />
                      </a>
                    </Button>
                    <p>
                      Choose <strong>All events</strong> and a rolling date range, then select{" "}
                      <strong>Get URL address</strong>. Paste the link below.
                    </p>
                    <label className="block font-semibold">
                      Private iLearn calendar link
                      <input
                        className={field + " mt-1"}
                        name="url"
                        type="password"
                        autoComplete="off"
                        required
                        maxLength={700}
                      />
                    </label>
                  </>
                ) : (
                  <>
                    <label className="block font-semibold">
                      iLearn username or email
                      <input className={field + " mt-1"} name="username" autoCapitalize="none" required />
                    </label>
                    <label className="block font-semibold">
                      iLearn password
                      <input type="password" className={field + " mt-1"} name="password" required />
                    </label>
                    <p>
                      Your separate iLearn password goes directly to iLearn. Never enter a Google password here.
                    </p>
                  </>
                )}
                <p className="leading-relaxed text-secondary-ink">
                  AccomplishAI keeps your {calendar ? "calendar link" : "iLearn access token"} encrypted until you
                  disconnect. Reconnect if iLearn expires access.
                </p>
                <Button disabled={!!busy}>{calendar ? "Sync calendar" : "Connect iLearn"}</Button>
              </form>
            </section>
            <aside className="max-w-sm self-start border-l-2 border-brand-line pl-5 text-secondary-ink md:mt-12">
              <h2 className="mb-2 font-semibold text-foreground">
                {calendar ? "What the link shares" : "What iLearn can share"}
              </h2>
              <p className="leading-relaxed">
                {calendar
                  ? "See events from courses included in the feed and receive phone reminders. With a calendar link, you’ll still upload your report on iLearn. If export is disabled, check notification preferences on iLearn."
                  : "See enrolled courses, available materials and assignment feedback. Review or schedule matching OJT reports if your school allows uploads."}
              </p>
              <Link className={link} href="/">
                Go to My Reports
              </Link>
            </aside>
          </div>
        </details>
      )}
      {hub?.source && !importing && (
        <>
          {data && (
            <>
              <nav aria-label="iLearn views" className="flex gap-5 border-b border-line sm:gap-8">
                {(["Courses", "Agenda", "Updates"] as const).map((tab) => (
                  <button
                    key={tab}
                    type="button"
                    onClick={() => setView(tab)}
                    aria-pressed={view === tab}
                    className="inline-flex min-h-12 items-center gap-1.5 border-b-2 border-transparent text-sm font-semibold text-secondary-ink aria-pressed:border-brand aria-pressed:text-brand sm:text-base"
                  >
                    <AppIcon
                      className="hidden sm:inline-block"
                      name={tab === "Courses" ? "folder" : tab === "Agenda" ? "calendar" : "history"}
                    />
                    {tab}
                    {tab === "Updates" && Object.keys(changes).length > 0 && (
                      <span className="text-xs text-positive">{Object.keys(changes).length}</span>
                    )}
                  </button>
                ))}
              </nav>
              {data.warnings.map((w) => (
                <p key={w} className="text-warning">
                  {w}
                </p>
              ))}
              {view === "Courses" && <CourseList data={data} now={now} open={openAgenda} />}
              {view === "Updates" && <UpdateList data={data} changes={changes} open={openAgenda} />}
            </>
          )}
          {data && view === "Agenda" && (
            <section className="min-w-0">
              <div className="mb-3 flex flex-wrap items-end justify-between gap-3">
                <h2 className="text-2xl font-semibold">
                  {temporary ? "School timeline" : account ? "Assignments" : "Calendar events"}
                </h2>
                <select
                  className={field + " max-w-full sm:max-w-60"}
                  value={course}
                  aria-label="Filter courses"
                  onChange={(e) => {
                    setCourse(e.target.value);
                    setResources(undefined);
                  }}
                >
                  <option value="">All courses ({data.courses.length})</option>
                  {data.courses.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.title}
                    </option>
                  ))}
                </select>
              </div>
              {temporary && course && (
                <a
                  className={link}
                  href={SCHOOL + "/course/view.php?id=" + course}
                  target="_blank"
                  rel="noreferrer"
                >
                  Open course on iLearn <AppIcon name="external-link" />
                </a>
              )}
              {account && (
                <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
                  <select
                    aria-label="Filter by submission status"
                    className={field + " max-w-52"}
                    value={filter}
                    onChange={(e) => setFilter(e.target.value)}
                  >
                    <option value="">Any status</option>
                    <option value="unchecked">Unchecked</option>
                    {Object.entries(label).map(([value, title]) => (
                      <option key={value} value={value}>
                        {title}
                      </option>
                    ))}
                  </select>
                  {rows.some((a) => !details[a.id]) && (
                    <Button
                      variant="ghost"
                      disabled={!!busy}
                      onClick={() =>
                        run("Reading submission history…", async () => {
                          const batch = rows.filter((a) => !details[a.id] && a.assignment).slice(0, 10);
                          for (const [index, a] of batch.entries()) {
                            setBusy("Checking " + (index + 1) + " of " + batch.length + " assignments…");
                            const d = await api<Details>("status", { id: a.assignment });
                            setDetails((prev) => ({ ...prev, [a.id]: d }));
                          }
                        })
                      }
                    >
                      Check {Math.min(10, rows.filter((a) => !details[a.id]).length)} unchecked
                    </Button>
                  )}
                </div>
              )}
              {account && course && (
                <div className="mb-4">
                  <Button
                    variant="outline"
                    disabled={!!busy}
                    onClick={() =>
                      run("Reading course materials…", async () =>
                        setResources(await api("materials", { id: Number(course) })),
                      )
                    }
                  >
                    Course materials
                  </Button>
                  {resources?.map((r) => (
                    <a className={link + " block w-full"} key={r.id} href={r.url} rel="noreferrer" target="_blank">
                      {r.title} <AppIcon name="external-link" />
                    </a>
                  ))}
                  {resources?.length === 0 && <p>No materials were shared for this course.</p>}
                </div>
              )}
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-control pb-1">
                <div className="flex gap-4">
                  {["Upcoming", "Past", "All"].map((s) => (
                    <button
                      key={s}
                      aria-pressed={section === s}
                      className="min-h-11 border-b-2 border-transparent font-semibold aria-pressed:border-brand aria-pressed:text-brand"
                      onClick={() => setSection(s)}
                    >
                      {s}
                    </button>
                  ))}
                </div>
                <input
                  type="search"
                  aria-label="Search activities"
                  placeholder="Search by title"
                  className={field + " sm:max-w-48"}
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                />
              </div>
              {!items.length && (
                <div className="py-8">
                  <p>
                    {filter && rows.some((a) => !details[a.id])
                      ? "Some assignments haven’t been checked. Check their status first."
                      : query
                        ? "No matching titles."
                        : "No activities in this view."}
                  </p>
                  <button
                    className={link}
                    onClick={() => {
                      setCourse("");
                      setSection("All");
                      setFilter("");
                      setQuery("");
                      setResources(undefined);
                    }}
                  >
                    Show all activities
                  </button>
                </div>
              )}
              {items.map((a) => {
                const d = details[a.id];
                const matching =
                  a.course === "407" || hub.source === "calendar"
                    ? reports.filter((r) => matchesCourseWeek(a.title, r.week, r.monday))
                    : [];
                return (
                  <article key={a.id} className="grid gap-x-4 border-b border-line py-4 sm:grid-cols-[11rem_1fr]">
                    <p className="text-sm font-medium text-brand-strong">
                      {a.due ? manilaDate(a.due) : "No due date"}
                    </p>
                    <div className="min-w-0">
                      <p className="text-xs text-secondary-ink">
                        {data.courses.find((c) => c.id === a.course)?.title}
                      </p>
                      <h3 className="mt-1 text-base font-semibold leading-snug">{a.title}</h3>
                      {d && (
                        <div role="status" className="mt-2 space-y-1 border-l-2 border-brand-line pl-3">
                          <strong>
                            {label[d.state]}
                            {d.grade && " · " + d.grade}
                          </strong>
                          {d.modified && <p>Updated {manilaDate(d.modified)}</p>}
                          {d.files?.map((f) => (
                            <p key={f}>{f}</p>
                          ))}
                          {d.feedback && <p>{d.feedback}</p>}
                        </div>
                      )}
                      <div className="flex flex-wrap gap-x-4">
                        {a.assignment && (
                          <button
                            className={link}
                            disabled={!!busy}
                            onClick={() =>
                              run("Checking assignment…", async () => {
                                const detail = await api<Details>("status", { id: a.assignment });
                                setDetails({ ...details, [a.id]: detail });
                              })
                            }
                          >
                            {d ? "Refresh status" : "Status & grade"}
                          </button>
                        )}
                        {matching.length === 1 && d?.state !== "submitted" && (
                          <Link className={link} href={"/?sendToIlearn=" + matching[0].id}>
                            Review Week {matching[0].week}
                          </Link>
                        )}
                        <a className={link} href={a.url} target="_blank" rel="noreferrer">
                          Open iLearn <AppIcon name="external-link" />
                        </a>
                      </div>
                    </div>
                  </article>
                );
              })}
            </section>
          )}
          {!temporary && (
            <>
              <div className="flex flex-wrap items-center justify-between gap-2 border-y border-line py-3">
                <div className="max-w-lg">
                  <strong>{hub.alerts ? "Phone alerts enabled" : "Get phone alerts"}</strong>
                  <p className="mt-1 text-xs leading-relaxed text-secondary-ink">
                    One phone per account. Checks run about every 15 minutes when the scheduler is active. Delivery
                    may be delayed.
                  </p>
                  {hub.checked && (
                    <p className="text-xs text-secondary-ink">Last check {manilaDate(hub.checked)}</p>
                  )}
                </div>
                <Button
                  disabled={!!busy}
                  variant={hub.alerts ? "outline" : "accent"}
                  onClick={() =>
                    run("Updating phone alerts…", async () => {
                      if (hub.alerts) await api("unsubscribe");
                      else await subscribe(hub.key);
                      setHub({ ...hub, alerts: !hub.alerts, checked: undefined, problem: undefined });
                    })
                  }
                >
                  {hub.alerts ? "Turn alerts off" : "Notify this phone"}
                </Button>
              </div>
              {!!hub.queue?.length && (
                <section>
                  <h2 className="text-lg font-semibold">Scheduled reports</h2>
                  {hub.queue.map((q) => (
                    <div
                      key={q.report_id}
                      className="flex flex-wrap items-center gap-x-4 border-b border-line py-2"
                    >
                      <strong>Week {q.week}</strong>
                      <span>{manilaDate(Date.parse(q.run_at) / 1000)}</span>
                      <span className="capitalize">{q.state}</span>
                      {q.state !== "checking" && (
                        <Button
                          variant="ghost"
                          disabled={!!busy}
                          onClick={() =>
                            run("Updating schedule…", async () => {
                              await api("cancel", { report: q.report_id });
                              setHub({
                                ...hub,
                                queue: hub.queue?.filter((item) => item.report_id !== q.report_id),
                              });
                            })
                          }
                        >
                          {q.state === "scheduled" ? "Cancel submission" : "Dismiss"}
                        </Button>
                      )}
                    </div>
                  ))}
                </section>
              )}
              <footer className="border-t border-line pt-3">
                {hub.problem && !data && (
                  <p className="mb-2">
                    If your access expired, disconnect below and connect again. You can also{" "}
                    <a href={SCHOOL + "/my/"} className="text-brand underline" target="_blank" rel="noreferrer">
                      sign in on iLearn
                    </a>{" "}
                    to check your courses.
                  </p>
                )}
                {confirm ? (
                  <div className="flex flex-wrap items-center gap-2">
                    <p>
                      Disconnecting removes saved access, alerts and pending submissions. A submission already in
                      progress may finish.
                    </p>
                    <Button
                      disabled={!!busy}
                      variant="destructive"
                      onClick={() => run("Disconnecting…", async () => reset(await api("disconnect")))}
                    >
                      Confirm disconnect
                    </Button>
                    <Button variant="ghost" onClick={() => setConfirm(false)}>
                      Keep connected
                    </Button>
                  </div>
                ) : (
                  <Button variant="ghost" disabled={!!busy} onClick={() => setConfirm(true)}>
                    Disconnect iLearn
                  </Button>
                )}
              </footer>
            </>
          )}
        </>
      )}
    </div>
  );
}
