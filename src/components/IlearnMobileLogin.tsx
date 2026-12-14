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
    <section className="school-start space-y-3" aria-label="Connect iLearn">
      <h2 className="text-xl font-semibold">Connect your courses</h2>
      <p className="text-secondary-ink">
        Sign in through iLearn to see assignments and updates here. First, check that your browser can return to AccomplishAI.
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
        <Button variant="outline" onClick={register}>
          <AppIcon name="google" />
          Set up Google sign-in
        </Button>
      )}
    </section>
  );
}
