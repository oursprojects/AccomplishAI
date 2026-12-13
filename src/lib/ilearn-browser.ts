import "server-only";
import type Browserbase from "@browserbasehq/sdk";
import { chromium, type Browser } from "playwright-core";
import { setTimeout as pause } from "node:timers/promises";
import { SCHOOL, type BrowserEvent } from "./ilearn-hub";
import { BrowserMessage, normalizeBrowserData, readSchoolDashboard } from "./ilearn-browser-data";

import { browserClient, sessionSeconds as duration, hasBudget, type BrowserConfig } from "./ilearn-browser-config";

let starting = false;

function providerURL(value: string, protocol: "wss:" | "https:") {
  const url = URL.parse(value);
  return (
    !!url &&
    url.protocol === protocol &&
    !url.port &&
    !url.username &&
    !url.password &&
    (url.hostname === "browserbase.com" || url.hostname.endsWith(".browserbase.com"))
  );
}

export async function openFreeSession(bb: Browserbase, projectId: string, signal: AbortSignal) {
  if (starting) throw new BrowserMessage("Another browser is starting. Finish that session first.");
  starting = true;
  try {
    const [usage, running, pending] = await Promise.all([
      bb.projects.usage(projectId, { signal }),
      bb.sessions.list({ status: "RUNNING" }, { signal }),
      bb.sessions.list({ status: "PENDING" }, { signal }),
    ]);
    if (!hasBudget(usage.browserMinutes))
      throw new BrowserMessage(
        "The free browser allowance is low or unavailable. Check Browserbase usage before trying again.",
      );
    if ([...running, ...pending].some((s) => s.projectId === projectId))
      throw new BrowserMessage("A browser is already open. Finish it or wait three minutes.");
    signal.throwIfAborted();
    return await bb.sessions.create(
      {
        projectId,
        api_timeout: duration,
        keepAlive: false,
        proxies: false,
        browserSettings: {
          recordSession: false,
          logSession: false,
          solveCaptchas: false,
          viewport: { width: 480, height: 820 },
        },
      },
      { signal },
    );
  } finally {
    starting = false;
  }
}

async function readAfterSignIn(browser: Browser, signal: AbortSignal, send: (message: BrowserEvent) => void) {
  let reading = false;
  while (browser.isConnected()) {
    signal.throwIfAborted();
    const page = browser
      .contexts()[0]
      ?.pages()
      .find((p) => {
        const url = URL.parse(p.url());
        return url?.origin === SCHOOL && /^\/my\/(?:courses\.php|index\.php)?$/.test(url.pathname);
      });
    if (page) {
      // Only inspect an iLearn dashboard. Never interact with sign-in pages.
      const ready = await page
        .locator(".usermenu .userbutton, #user-menu-toggle, [data-region='user-menu']")
        .first()
        .isVisible()
        .catch(() => false);
      if (ready) {
        if (!reading) send({ kind: "reading" });
        reading = true;
        const raw = await readSchoolDashboard(page).catch(() => {
          throw new BrowserMessage(
            "iLearn didn’t return the course list. Check that your account can open My courses.",
          );
        });
        if (raw) return normalizeBrowserData(raw);
      }
    }
    await pause(1100, undefined, { signal });
  }
  throw new BrowserMessage("The temporary browser closed. Start a new session to try again.");
}

export async function importFromBrowser(
  config: BrowserConfig,
  signal: AbortSignal,
  send: (message: BrowserEvent) => void,
) {
  const bb = browserClient(config.apiKey);
  const session = await openFreeSession(bb, config.projectId, signal);
  let browser: Browser | undefined;
  const close = () => {
    void browser?.close().catch(() => {});
  };
  signal.addEventListener("abort", close, { once: true });
  try {
    signal.throwIfAborted();
    if (
      session.projectId !== config.projectId ||
      session.keepAlive ||
      session.contextId ||
      !providerURL(session.connectUrl, "wss:")
    )
      throw new BrowserMessage("The provider could not start an isolated session.");
    browser = await chromium.connectOverCDP(session.connectUrl, { timeout: 12000, noDefaults: true });
    signal.throwIfAborted();
    const page = browser.contexts()[0]?.pages()[0];
    if (!page) throw new BrowserMessage("The temporary browser could not open iLearn.");
    await page.goto(SCHOOL + "/my/courses.php", { waitUntil: "domcontentloaded", timeout: 22000 });
    const live = await bb.sessions.debug(session.id, { expiresIn: duration }, { signal });
    if (!providerURL(live.debuggerUrl, "https:") || live.debuggerUrl.includes(config.apiKey))
      throw new BrowserMessage("The provider did not supply a safe Live View link.");
    send({ kind: "login", url: live.debuggerUrl, expires: Date.parse(session.expiresAt) });
    return await readAfterSignIn(browser, signal, send);
  } finally {
    signal.removeEventListener("abort", close);
    // Keep-alive is disabled. Explicitly request release even on cancellation or a failed connection.
    await Promise.allSettled([
      browser?.close(),
      bb.sessions.update(session.id, { projectId: config.projectId, status: "REQUEST_RELEASE" }),
    ]);
  }
}
