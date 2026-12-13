"use client";

import { useState } from "react";
import { Button } from "./ui/button";
import { AppIcon } from "./icons/AppIcon";

export function IlearnMobileLogin() {
  const [test, setTest] = useState("");
  const [unavailable, setUnavailable] = useState(false);

  function register() {
    setUnavailable(false);
    try {
      if (!window.isSecureContext || typeof navigator.registerProtocolHandler !== "function") {
        setUnavailable(true);
        return;
      }
      const id = crypto.randomUUID();
      localStorage.setItem("ilearn-link-test", JSON.stringify({ id, expires: Date.now() + 300000 }));
      navigator.registerProtocolHandler("web+accomplishilearn", location.origin + "/api/ilearn/sso/return#%s");
      setTest(id);
    } catch {
      setUnavailable(true);
    }
  }

  return (
    <section className="max-w-2xl space-y-3 border-t border-line pt-5" aria-label="Connect iLearn">
      <h2 className="text-xl font-semibold">Bring your courses into AccomplishAI</h2>
      <p className="text-secondary-ink">
        Connect once through iLearn’s Google sign-in to see assignments and school updates on all your devices.
        Your browser must first be able to open AccomplishAI links.
      </p>
      {unavailable ? (
        <p role="status" className="border-l-2 border-brand pl-3">
          This browser can’t register an app link. Open AccomplishAI in desktop Chrome or Edge, sign in with the
          same account and connect iLearn there. Then reload this page on your phone.
        </p>
      ) : test ? (
        <>
          <p role="status">
            Allow this site to open its own links, then test the return link. Choose AccomplishAI only. If nothing
            opens, try desktop Chrome or Edge. The test expires in five minutes.
          </p>
          <div className="flex flex-wrap gap-2">
            <Button asChild>
              <a href={"web+accomplishilearn:check-" + test} rel="noreferrer">
                Test return link
              </a>
            </Button>
            <Button variant="outline" onClick={register}>
              Request permission again
            </Button>
          </div>
        </>
      ) : (
        <Button onClick={register}>
          <AppIcon name="google" />
          Set up Google sign-in
        </Button>
      )}
    </section>
  );
}
