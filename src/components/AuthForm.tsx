"use client";

import { useEffect, useRef, useState } from "react";
import Image from "next/image";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useClerk, useSignIn } from "@clerk/nextjs";
import { ArrowLeft, ArrowRight, CalendarDays, Check, EyeOff, FileText, Loader2 } from "lucide-react";
import type { AntiBotChallenge } from "@/lib/anti-bot";
import { Icons8Icon } from "@/components/icons/Icons8Icon";
import { RequestProgress, useOnline } from "@/components/ConnectionStatus";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { sanitizeRedirectPath } from "@/lib/redirect-safety";

type AuthMode = "signin" | "signup";
type AuthStep =
  | "credentials"
  | "verify_email_code"
  | "verify_mfa_code"
  | "forgot_math"
  | "reset_code"
  | "reset_password";

interface UnapprovedSessionInfo {
  email: string;
  status: "no_account" | "pending_approval" | "request_rejected";
}

interface AuthFormProps {
  initialChallenge: AntiBotChallenge;
  unapprovedSession?: UnapprovedSessionInfo | null;
}

function extractAuthError(err: unknown, fallback: string): string {
  if (err && typeof err === "object") {
    const rec = err as {
      longMessage?: unknown;
      message?: unknown;
      errors?: Array<{ longMessage?: string; message?: string }>;
    };
    const msg =
      (typeof rec.longMessage === "string" && rec.longMessage.trim()) ||
      (typeof rec.message === "string" && rec.message.trim()) ||
      rec.errors?.[0]?.longMessage ||
      rec.errors?.[0]?.message ||
      "";
    if (msg) {
      return msg.replace(/clerk/gi, "authentication");
    }
  }
  return fallback;
}

function formatStatusMessage(
  code: string | null,
  email?: string | null,
): { error?: string; notice?: string } {
  const who = email?.trim() ? ` (${email.trim()})` : "";
  switch (code) {
    case "session_expired":
      return { notice: "Sign in again to return to your report. Any report draft on this device will be restored." };
    case "no_account":
      return {
        error: `No account connected${who}. Ask your administrator or submit an intern access request.`,
      };
    case "pending_approval":
      return {
        error: `Your account request${who} is still pending administrator approval.`,
      };
    case "request_rejected":
      return {
        error: `Your access request${who} was declined. Contact your administrator or sign in with another approved email.`,
      };
    case "human_check_required":
      return {
        error: "Please solve the human math check before requesting Google access.",
      };
    case "request_sent":
      return {
        notice: `Access request submitted${who}! You can sign in once the administrator approves your account.`,
      };
    case "already_pending":
      return {
        notice: `Your request${who} is already pending administrator approval.`,
      };
    case "oauth_failed":
    case "google_failed":
      return {
        error: "Google sign-in could not be completed. Please try again.",
      };
    case "deleted":
      return {
        notice: "Your account has been permanently deleted.",
      };
    default:
      return {};
  }
}

export function AuthForm({ initialChallenge, unapprovedSession }: AuthFormProps) {
  const router = useRouter();
  const searchParams = useSearchParams();
  const safeNext = sanitizeRedirectPath(searchParams.get("next"), "/");
  const initialMode: AuthMode = searchParams.get("mode") === "signup" ? "signup" : "signin";

  const { signOut } = useClerk();
  const { signIn, fetchStatus: signInFetchStatus } = useSignIn();

  const paramError = searchParams.get("error");
  const paramNotice = searchParams.get("notice");
  const paramEmail = searchParams.get("email");

  const initialStatus = unapprovedSession
    ? formatStatusMessage(unapprovedSession.status, unapprovedSession.email)
    : paramError
      ? formatStatusMessage(paramError, paramEmail)
      : paramNotice
        ? formatStatusMessage(paramNotice, paramEmail)
        : {};

  const [mode, setMode] = useState<AuthMode>(initialMode);
  const [step, setStep] = useState<AuthStep>("credentials");
  const [useEmailCodeSignIn, setUseEmailCodeSignIn] = useState(false);

  const [fullName, setFullName] = useState("");
  const [office, setOffice] = useState("DNX");
  const [email, setEmail] = useState(unapprovedSession?.email || paramEmail || "");
  const [emailTouched, setEmailTouched] = useState(false);
  const [password, setPassword] = useState("");
  const [code, setCode] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);

  const [challenge, setChallenge] = useState<AntiBotChallenge>(initialChallenge);
  const [mathAnswer, setMathAnswer] = useState("");
  const [refreshingMath, setRefreshingMath] = useState(false);

  const [busyAction, setBusyAction] = useState<"google" | "submit" | null>(null);
  const [notice, setNotice] = useState<string | null>(initialStatus.notice ?? null);
  const [error, setError] = useState<string | null>(initialStatus.error ?? null);

  const clearedUnapprovedRef = useRef(false);
  useEffect(() => {
    if (unapprovedSession && !clearedUnapprovedRef.current) {
      clearedUnapprovedRef.current = true;
      void signOut().catch(() => {});
    }
  }, [unapprovedSession, signOut]);

  const online = useOnline();
  const working = busyAction !== null || signInFetchStatus === "fetching";
  const isBusy = working || !online;
  const emailError = (emailTouched || email.trim().includes("@")) && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())
    ? "Enter a valid workspace email address." : null;

  async function refreshChallenge() {
    setRefreshingMath(true);
    try {
      const res = await fetch("/api/anti-bot", { cache: "no-store" });
      if (res.ok) {
        const next = (await res.json()) as AntiBotChallenge;
        setChallenge(next);
        setMathAnswer("");
      }
    } finally {
      setRefreshingMath(false);
    }
  }

  async function verifyApprovedAndEnter() {
    const res = await fetch("/api/auth/oauth-complete", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ intent: "signin" }),
    });
    const data = (await res.json()) as { approved?: boolean; reason?: string; email?: string };
    if (data.approved) {
      router.push(safeNext);
      router.refresh();
      return;
    }
    await signOut().catch(() => {});
    const status = formatStatusMessage(data.reason ?? "no_account", data.email);
    setError(status.error ?? "No approved workspace account found for this email.");
    setStep("credentials");
  }

  async function finalizeSignIn() {
    if (!signIn) return;
    const { error: finErr } = await signIn.finalize({
      navigate: async () => {},
    });
    if (finErr) {
      setError(extractAuthError(finErr, "Could not complete sign-in."));
      return;
    }
    await verifyApprovedAndEnter();
  }

  async function handleGoogleAuth() {
    setError(null);
    setNotice(null);
    if (!signIn) {
      setError("Authentication service is still loading. Please try again.");
      return;
    }

    setBusyAction("google");
    try {
      let callbackUrl =
        safeNext !== "/"
          ? `/sso-callback?intent=signin&next=${encodeURIComponent(safeNext)}`
          : "/sso-callback?intent=signin";

      if (mode === "signup") {
        // Require solved anti-bot math check before Google intern request
        const verifyRes = await fetch("/api/anti-bot", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            token: challenge.token,
            answer: mathAnswer,
            purpose: "google_request",
          }),
        });
        const verifyJson = (await verifyRes.json()) as {
          ok?: boolean;
          grant?: string;
          error?: string;
          freshChallenge?: AntiBotChallenge;
        };
        if (!verifyRes.ok || !verifyJson.ok || !verifyJson.grant) {
          if (verifyJson.freshChallenge) setChallenge(verifyJson.freshChallenge);
          setMathAnswer("");
          setError(verifyJson.error ?? "Solve the human math check before continuing with Google.");
          return;
        }
        callbackUrl = `/sso-callback?intent=request&grant=${encodeURIComponent(verifyJson.grant)}${
          safeNext !== "/" ? `&next=${encodeURIComponent(safeNext)}` : ""
        }`;
      }

      // Always clear any lingering browser auth session first so switching Google accounts never collides
      await Promise.race([
        signOut().catch(() => {}),
        new Promise<void>((resolve) => setTimeout(resolve, 600)),
      ]);

      // Route BOTH redirectUrl and redirectCallbackUrl through /sso-callback so returning Google users
      // cannot bypass the database approval / request gate.
      const { error: ssoErr } = await signIn.sso({
        strategy: "oauth_google",
        redirectUrl: callbackUrl,
        redirectCallbackUrl: callbackUrl,
      });
      if (ssoErr) {
        setError(extractAuthError(ssoErr, "Could not start Google sign-in."));
      }
    } finally {
      setBusyAction(null);
    }
  }

  async function handleCredentialsSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setNotice(null);

    const trimmedEmail = email.trim().toLowerCase();
    if (!trimmedEmail || !trimmedEmail.includes("@")) {
      setError("Enter a valid email address.");
      return;
    }

    setBusyAction("submit");
    try {
      if (mode === "signup") {
        if (fullName.trim().length < 2) {
          setError("Please enter your full name.");
          return;
        }
        if (password.length < 8) {
          setError("Password must be at least 8 characters.");
          return;
        }

        const res = await fetch("/api/account-requests", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            fullName: fullName.trim(),
            office: office.trim() || "DNX",
            email: trimmedEmail,
            password,
            antiBotToken: challenge.token,
            antiBotAnswer: mathAnswer,
          }),
        });
        const json = (await res.json()) as {
          ok?: boolean;
          message?: string;
          error?: string;
          freshChallenge?: AntiBotChallenge;
        };
        if (json.freshChallenge) {
          setChallenge(json.freshChallenge);
          setMathAnswer("");
        }
        if (!res.ok || !json.ok) {
          setError(json.error ?? "Could not submit your access request.");
          return;
        }
        setNotice(json.message ?? "Access request submitted! Await administrator approval.");
        setPassword("");
        setFullName("");
        setMode("signin");
        return;
      }

      if (!signIn) {
        setError("Authentication service is still loading.");
        return;
      }

      if (useEmailCodeSignIn) {
        const { error: sendErr } = await signIn.emailCode.sendCode({ emailAddress: trimmedEmail });
        if (sendErr) {
          setError(extractAuthError(sendErr, "Could not send sign-in code."));
          return;
        }
        setCode("");
        setNotice(`Enter the 6-digit code sent to ${trimmedEmail}.`);
        setStep("verify_email_code");
        return;
      }

      if (password.length < 6) {
        setError("Enter your password (at least 6 characters).");
        return;
      }

      const { error: pwErr } = await signIn.password({
        emailAddress: trimmedEmail,
        password,
      });
      if (pwErr) {
        setError(extractAuthError(pwErr, "Incorrect email or password."));
        return;
      }

      if (signIn.status === "complete") {
        await finalizeSignIn();
        return;
      }

      if (signIn.status === "needs_second_factor" || signIn.status === "needs_client_trust") {
        const { error: mfaErr } = await signIn.mfa.sendEmailCode();
        if (mfaErr) {
          setError(extractAuthError(mfaErr, "Additional verification required."));
          return;
        }
        setCode("");
        setNotice(`Enter the verification code sent to ${trimmedEmail}.`);
        setStep("verify_mfa_code");
        return;
      }

      if (signIn.status === "needs_first_factor") {
        const { error: codeErr } = await signIn.emailCode.sendCode({ emailAddress: trimmedEmail });
        if (codeErr) {
          setError(extractAuthError(codeErr, "Sign in with email verification code or Google."));
          return;
        }
        setCode("");
        setNotice(`Enter the sign-in code sent to ${trimmedEmail}.`);
        setStep("verify_email_code");
        return;
      }

      setError("Additional sign-in step required. Try Google or email verification code.");
    } finally {
      setBusyAction(null);
    }
  }

  async function handleStartPasswordReset(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setNotice(null);

    const trimmedEmail = email.trim().toLowerCase();
    if (!trimmedEmail || !trimmedEmail.includes("@")) {
      setError("Enter your workspace email address first.");
      return;
    }
    if (!signIn) return;

    setBusyAction("submit");
    try {
      const verifyRes = await fetch("/api/anti-bot", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          token: challenge.token,
          answer: mathAnswer,
          purpose: "reset_password",
        }),
      });
      const verifyJson = (await verifyRes.json()) as {
        ok?: boolean;
        error?: string;
        freshChallenge?: AntiBotChallenge;
      };
      if (!verifyRes.ok || !verifyJson.ok) {
        if (verifyJson.freshChallenge) setChallenge(verifyJson.freshChallenge);
        setMathAnswer("");
        setError(verifyJson.error ?? "Solve the math verification question first.");
        return;
      }

      const { error: createErr } = await signIn.create({ identifier: trimmedEmail });
      if (createErr) {
        setError(extractAuthError(createErr, "Could not start password reset."));
        return;
      }
      const { error: sendErr } = await signIn.resetPasswordEmailCode.sendCode();
      if (sendErr) {
        setError(extractAuthError(sendErr, "Could not send password reset code."));
        return;
      }
      setCode("");
      setNewPassword("");
      setNotice(`Enter the password reset code sent to ${trimmedEmail}.`);
      setStep("reset_code");
    } finally {
      setBusyAction(null);
    }
  }

  async function handleVerifyCodeSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setNotice(null);
    const trimmedCode = code.trim();
    if (trimmedCode.length < 6) {
      setError("Enter the 6-digit verification code.");
      return;
    }
    if (!signIn) return;

    setBusyAction("submit");
    try {
      if (step === "verify_email_code") {
        const { error: vErr } = await signIn.emailCode.verifyCode({ code: trimmedCode });
        if (vErr) {
          setError(extractAuthError(vErr, "Invalid sign-in code."));
          return;
        }
        if (signIn.status === "complete") {
          await finalizeSignIn();
        } else if (signIn.status === "needs_second_factor" || signIn.status === "needs_client_trust") {
          await signIn.mfa.sendEmailCode();
          setCode("");
          setNotice("Enter the second-factor verification code sent to your email.");
          setStep("verify_mfa_code");
        }
        return;
      }

      if (step === "verify_mfa_code") {
        const { error: mErr } = await signIn.mfa.verifyEmailCode({ code: trimmedCode });
        if (mErr) {
          setError(extractAuthError(mErr, "Invalid verification code."));
          return;
        }
        if (signIn.status === "complete") {
          await finalizeSignIn();
        }
        return;
      }

      if (step === "reset_code") {
        const { error: rErr } = await signIn.resetPasswordEmailCode.verifyCode({ code: trimmedCode });
        if (rErr) {
          setError(extractAuthError(rErr, "Invalid reset code."));
          return;
        }
        setStep("reset_password");
        setNotice("Choose a new password (at least 8 characters).");
      }
    } finally {
      setBusyAction(null);
    }
  }

  async function handleResetPasswordSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    if (!signIn) return;
    if (newPassword.length < 8) {
      setError("New password must be at least 8 characters.");
      return;
    }

    setBusyAction("submit");
    try {
      const { error: subErr } = await signIn.resetPasswordEmailCode.submitPassword({
        password: newPassword,
      });
      if (subErr) {
        setError(extractAuthError(subErr, "Could not update password."));
        return;
      }
      if (signIn.status === "complete") {
        await finalizeSignIn();
      }
    } finally {
      setBusyAction(null);
    }
  }

  function resetToCredentials(nextMode?: AuthMode) {
    setError(null);
    setNotice(null);
    setCode("");
    setNewPassword("");
    setStep("credentials");
    if (nextMode) {
      setMode(nextMode);
      setUseEmailCodeSignIn(false);
    }
  }

  const mathChallengeBlock = (
    <div className="rounded-xl border border-[#E6DFD3] bg-[#F7F4EE]/90 px-3 py-2 flex items-center gap-2.5">
      <Icons8Icon name="math" className="size-5 shrink-0" />
      <div className="min-w-0 flex-1">
        <span className="block text-[10px] font-medium uppercase tracking-wider text-[#7B7266]">
          Human Check
        </span>
        <span className="font-mono text-sm font-semibold text-[#1F1B16]">{challenge.question}</span>
      </div>
      <Input
        type="text"
        inputMode="numeric"
        aria-label="Human verification math answer"
        value={mathAnswer}
        onChange={(e) => setMathAnswer(e.target.value)}
        placeholder="Answer"
        className="w-20 h-8 bg-white text-center font-mono text-sm"
      />
      <button
        type="button"
        onClick={() => void refreshChallenge()}
        disabled={refreshingMath || isBusy}
        title="New math question"
        aria-label="New math question"
        className="inline-flex size-8 items-center justify-center rounded-lg border border-[#D9D2C5] bg-white hover:bg-[#EFE9DF] transition-colors cursor-pointer shrink-0"
      >
        <Icons8Icon name="refresh" className={`size-4 ${refreshingMath ? "animate-spin" : ""}`} />
      </button>
    </div>
  );

  return (
    <main className="auth-layout">
      <aside className="auth-story">
        <div className="auth-story-content">
          <Link href="/login" className="auth-brand" aria-label="Accomplish AI sign in">
            <Image src="/logo.png" alt="" width={40} height={40} className="rounded-xl bg-white p-1" priority />
            <span>Accomplish AI</span>
          </Link>
          <div className="auth-story-copy">
            <h2>Your internship, in one place.</h2>
            <p>Turn daily work into weekly reports and see how close you are to completing your hours.</p>
          </div>
          <div className="auth-document" aria-hidden="true">
            <div className="auth-document-heading"><FileText className="size-5" /> Weekly Accomplishment Report</div>
            <div className="auth-document-date"><CalendarDays className="size-4" /> Monday – Friday</div>
            <div className="auth-document-line"><Check className="size-4" /><span /></div>
            <div className="auth-document-line"><Check className="size-4" /><span /></div>
            <div className="auth-document-line"><Check className="size-4" /><span /></div>
            <div className="auth-document-footer">Word <span>PDF</span></div>
          </div>
        </div>
      </aside>
      <div className="auth-main">
        <div className="auth-panel">
            {step === "credentials" && (
              <div
                role="tablist"
                aria-label="Authentication mode"
                className="grid grid-cols-2 rounded-xl border border-[#DCE3EE] bg-[#EFF3F9] p-1 text-sm font-medium"
              >
                <button
                  type="button"
                  role="tab"
                  aria-selected={mode === "signin"}
                  onClick={() => resetToCredentials("signin")}
                  className={`inline-flex items-center justify-center gap-1.5 rounded-lg py-2.5 transition-colors cursor-pointer ${
                    mode === "signin"
                      ? "bg-white text-[#1F1B16] shadow-[0_1px_2px_rgba(31,27,22,0.08)] border border-[#E6DFD3]"
                      : "text-[#5E554A] hover:text-[#1F1B16]"
                  }`}
                >
                  <Icons8Icon name="sign" className="size-4" />
                  <span>Sign in</span>
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={mode === "signup"}
                  onClick={() => resetToCredentials("signup")}
                  className={`inline-flex items-center justify-center gap-1.5 rounded-lg py-2.5 transition-colors cursor-pointer ${
                    mode === "signup"
                      ? "bg-white text-[#1F1B16] shadow-[0_1px_2px_rgba(31,27,22,0.08)] border border-[#E6DFD3]"
                      : "text-[#5E554A] hover:text-[#1F1B16]"
                  }`}
                >
                  <Icons8Icon name="profile" className="size-4" />
                  <span>Request account</span>
                </button>
              </div>
            )}

            <div className="space-y-2">
              <div className="flex items-center gap-2">
                <Icons8Icon
                  name={
                    step === "reset_password" || step === "forgot_math"
                      ? "lock"
                      : step !== "credentials"
                        ? "mail"
                        : mode === "signup"
                          ? "approval"
                          : "sign"
                  }
                  className="size-6 shrink-0"
                />
                <h1 className="text-2xl sm:text-3xl font-semibold tracking-tight text-[#16233F]">
                  {step === "forgot_math"
                    ? "Reset password"
                    : step === "reset_password"
                      ? "Set new password"
                      : step !== "credentials"
                        ? "Verify your email"
                        : mode === "signup"
                          ? "Request intern access"
                          : "Welcome back"}
                </h1>
              </div>
              <p className="text-sm leading-relaxed text-[#485771]">
                {step === "forgot_math"
                  ? "Verify you're human to receive a reset code"
                  : step !== "credentials"
                    ? notice || "Enter your verification code to continue"
                    : mode === "signup"
                      ? "Submit a request with Google or email for admin approval"
                      : "Sign in with Google or your approved workspace email"}
              </p>
            </div>

            {working && (
              <RequestProgress
                label={busyAction === "google" ? "Opening Google sign-in…" : mode === "signup" ? "Submitting your access request…" : "Checking your details…"}
                slowLabel="Still waiting for sign-in. Keep this tab open while we finish."
              />
            )}

            {error && (
              <Alert variant="destructive" role="alert" className="py-2 text-xs">
                <AlertDescription className="flex items-center gap-2">
                  <Icons8Icon name="warning" className="size-4 shrink-0" />
                  <span>{error}</span>
                </AlertDescription>
              </Alert>
            )}

            {notice && step === "credentials" && !error && (
              <Alert role="status" className="py-2 text-xs border-[#BCE3CA] bg-[#EEF8F2] text-[#14532D]">
                <AlertDescription className="flex items-center gap-2">
                  <Icons8Icon name="approval" className="size-4 shrink-0" />
                  <span>{notice}</span>
                </AlertDescription>
              </Alert>
            )}

            {step === "credentials" && (
              <>
                {mode === "signin" && (
                  <>
                    <Button
                      type="button"
                      variant="outline"
                      size="lg"
                      onClick={() => void handleGoogleAuth()}
                      disabled={isBusy}
                      className="w-full min-h-11 bg-white border-[#D9D2C5] hover:bg-[#EFE9DF] font-medium justify-center gap-2"
                    >
                      {busyAction === "google" ? (
                        <Loader2 className="size-4 animate-spin" />
                      ) : (
                        <Icons8Icon name="google" className="size-4" />
                      )}
                      <span>Continue with Google</span>
                    </Button>

                    <div className="relative flex items-center">
                      <div className="flex-1 border-t border-[#E6DFD3]" />
                      <span className="px-2.5 font-mono text-[10px] uppercase tracking-wider text-[#7B7266]">
                        or email
                      </span>
                      <div className="flex-1 border-t border-[#E6DFD3]" />
                    </div>
                  </>
                )}

                <form onSubmit={handleCredentialsSubmit} className="space-y-2.5">
                  {mode === "signup" && (
                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                      <div className="sm:col-span-2 space-y-1">
                        <label htmlFor="auth-fullname" className="block text-xs font-medium text-[#1F1B16]">
                          Full name
                        </label>
                        <div className="relative">
                          <Icons8Icon
                            name="profile"
                            className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 size-4"
                          />
                          <Input
                            id="auth-fullname"
                            type="text"
                            required
                            value={fullName}
                            onChange={(e) => setFullName(e.target.value)}
                            placeholder="Juan Dela Cruz"
                            className="pl-8 h-11 bg-[#F7F9FD] focus:bg-white text-sm"
                          />
                        </div>
                      </div>
                      <div className="space-y-1">
                        <label htmlFor="auth-office" className="block text-xs font-medium text-[#1F1B16]">
                          Office
                        </label>
                        <Input
                          id="auth-office"
                          type="text"
                          value={office}
                          onChange={(e) => setOffice(e.target.value)}
                          placeholder="DNX"
                          className="h-11 bg-[#F7F9FD] focus:bg-white text-sm"
                        />
                      </div>
                    </div>
                  )}

                  <div className="space-y-1">
                    <label htmlFor="auth-email" className="block text-xs font-medium text-[#1F1B16]">
                      Email address
                    </label>
                    <div className="relative">
                      <Icons8Icon
                        name="mail"
                        className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 size-4"
                      />
                      <Input
                        id="auth-email"
                        type="email"
                        required
                        autoComplete="email"
                        value={email}
                        onBlur={() => setEmailTouched(true)}
                        aria-invalid={Boolean(emailError)}
                        aria-describedby={emailError ? "auth-email-error" : undefined}
                        onChange={(e) => setEmail(e.target.value)}
                        placeholder="you@domain.com"
                        className="pl-8 h-11 bg-[#F7F9FD] focus:bg-white text-sm"
                      />
                    </div>
                    {emailError && <p id="auth-email-error" className="text-xs text-red-700">{emailError}</p>}
                  </div>

                  {(mode === "signup" || !useEmailCodeSignIn) && (
                    <div className="space-y-1">
                      <div className="flex items-center justify-between gap-2">
                        <label htmlFor="auth-password" className="block text-xs font-medium text-[#1F1B16]">
                          Password
                        </label>
                        {mode === "signin" && (
                          <div className="flex items-center gap-2.5 text-xs">
                            <button
                              type="button"
                              onClick={() => {
                                setError(null);
                                setUseEmailCodeSignIn(true);
                              }}
                              className="text-[#5E554A] hover:text-[#1F1B16] underline-offset-4 hover:underline cursor-pointer"
                            >
                              Use code
                            </button>
                            <button
                              type="button"
                              onClick={() => {
                                setError(null);
                                setNotice(null);
                                setStep("forgot_math");
                              }}
                              className="text-[#1D4ED8] hover:underline underline-offset-4 cursor-pointer"
                            >
                              Forgot password?
                            </button>
                          </div>
                        )}
                      </div>
                      <div className="relative">
                        <Icons8Icon
                          name="lock"
                          className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 size-4"
                        />
                        <Input
                          id="auth-password"
                          type={showPassword ? "text" : "password"}
                          required
                          minLength={mode === "signup" ? 8 : 6}
                          autoComplete={mode === "signup" ? "new-password" : "current-password"}
                          value={password}
                          onChange={(e) => setPassword(e.target.value)}
                          placeholder={mode === "signup" ? "At least 8 characters" : "Enter password"}
                          className="pl-8 pr-10 h-11 bg-[#F7F9FD] focus:bg-white text-sm"
                        />
                        <button
                          type="button"
                          onClick={() => setShowPassword((v) => !v)}
                          aria-label={showPassword ? "Hide password" : "Show password"}
                          className="absolute right-0 top-1/2 -translate-y-1/2 inline-flex size-9 items-center justify-center rounded-lg text-[#7B7266] hover:text-[#1F1B16] cursor-pointer"
                        >
                          {showPassword ? (
                            <EyeOff className="size-4 stroke-[1.5]" />
                          ) : (
                            <Icons8Icon name="eye" className="size-4" />
                          )}
                        </button>
                      </div>
                    </div>
                  )}

                  {mode === "signin" && useEmailCodeSignIn && (
                    <div className="flex items-center justify-between text-xs pt-0.5">
                      <span className="text-[#5E554A]">Send a 6-digit login code to your inbox.</span>
                      <button
                        type="button"
                        onClick={() => setUseEmailCodeSignIn(false)}
                        className="text-[#1D4ED8] hover:underline cursor-pointer"
                      >
                        Use password
                      </button>
                    </div>
                  )}

                  {mode === "signup" && mathChallengeBlock}

                  <Button
                    type="submit"
                    variant="accent"
                    size="lg"
                    disabled={isBusy || Boolean(emailError)}
                    className="w-full min-h-11 mt-1"
                  >
                    {busyAction === "submit" ? (
                      <>
                        <Loader2 className="size-4 animate-spin" />
                        <span>{mode === "signup" ? "Submitting request…" : "Signing in…"}</span>
                      </>
                    ) : (
                      <>
                        <Icons8Icon name={mode === "signup" ? "approval" : "sign"} className="size-4" />
                        <span>
                          {mode === "signup"
                            ? "Submit access request"
                            : useEmailCodeSignIn
                              ? "Email me a sign-in code"
                              : "Sign in to workspace"}
                        </span>
                        <ArrowRight className="size-4 stroke-[1.5]" />
                      </>
                    )}
                  </Button>

                  {mode === "signup" && (
                    <Button
                      type="button"
                      variant="outline"
                      size="lg"
                      onClick={() => void handleGoogleAuth()}
                      disabled={isBusy}
                      className="w-full h-9 bg-white border-[#D9D2C5] hover:bg-[#EFE9DF] font-medium justify-center gap-2 text-xs"
                    >
                      {busyAction === "google" ? (
                        <Loader2 className="size-4 animate-spin" />
                      ) : (
                        <Icons8Icon name="google" className="size-4" />
                      )}
                      <span>Request Access with Google</span>
                    </Button>
                  )}
                </form>

                <div className="flex items-center justify-center gap-1.5 pt-1 border-t border-[#E6DFD3] text-[11px] text-[#7B7266]">
                  <Icons8Icon name="shield" className="size-3.5 shrink-0" />
                  <span>Admin-approved access · Weekly OJT documentation</span>
                </div>
              </>
            )}

            {step === "forgot_math" && (
              <form onSubmit={handleStartPasswordReset} className="space-y-3">
                <div className="space-y-1">
                  <label htmlFor="reset-email" className="block text-xs font-medium text-[#1F1B16]">
                    Workspace email
                  </label>
                  <div className="relative">
                    <Icons8Icon
                      name="mail"
                      className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 size-4"
                    />
                    <Input
                      id="reset-email"
                      type="email"
                      required
                      value={email}
                        onBlur={() => setEmailTouched(true)}
                        aria-invalid={Boolean(emailError)}
                        aria-describedby={emailError ? "auth-email-error" : undefined}
                      onChange={(e) => setEmail(e.target.value)}
                      placeholder="you@domain.com"
                      className="pl-8 h-11 bg-[#F7F9FD] focus:bg-white text-sm"
                    />
                  </div>
                  {emailError && <p id="auth-email-error" className="text-xs text-red-700">{emailError}</p>}
                </div>

                {mathChallengeBlock}

                <div className="flex items-center gap-2">
                  <Button
                    type="button"
                    variant="outline"
                    size="lg"
                    disabled={isBusy}
                    onClick={() => resetToCredentials("signin")}
                    className="h-10"
                  >
                    <ArrowLeft className="size-4 stroke-[1.5]" />
                    <span>Back</span>
                  </Button>
                  <Button type="submit" variant="accent" size="lg" disabled={isBusy} className="flex-1 h-10">
                    {busyAction === "submit" ? (
                      <>
                        <Loader2 className="size-4 animate-spin" />
                        <span>Sending…</span>
                      </>
                    ) : (
                      <>
                        <span>Send reset code</span>
                        <ArrowRight className="size-4 stroke-[1.5]" />
                      </>
                    )}
                  </Button>
                </div>
              </form>
            )}

            {(step === "verify_email_code" || step === "verify_mfa_code" || step === "reset_code") && (
              <form onSubmit={handleVerifyCodeSubmit} className="space-y-3">
                <div className="space-y-1">
                  <label htmlFor="auth-code" className="block text-xs font-medium text-[#1F1B16]">
                    6-digit verification code
                  </label>
                  <div className="relative">
                    <Icons8Icon
                      name="key"
                      className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 size-4"
                    />
                    <Input
                      id="auth-code"
                      type="text"
                      inputMode="numeric"
                      autoFocus
                      required
                      value={code}
                      onChange={(e) => setCode(e.target.value)}
                      placeholder="123456"
                      className="pl-9 h-10 bg-[#F7F4EE] focus:bg-white tracking-[0.22em] font-mono text-base"
                    />
                  </div>
                </div>

                <div className="flex items-center gap-2">
                  <Button
                    type="button"
                    variant="outline"
                    size="lg"
                    disabled={isBusy}
                    onClick={() => resetToCredentials()}
                    className="h-10"
                  >
                    <ArrowLeft className="size-4 stroke-[1.5]" />
                    <span>Back</span>
                  </Button>
                  <Button type="submit" variant="accent" size="lg" disabled={isBusy} className="flex-1 h-10">
                    {busyAction === "submit" ? (
                      <>
                        <Loader2 className="size-4 animate-spin" />
                        <span>Verifying…</span>
                      </>
                    ) : (
                      <>
                        <span>Verify &amp; continue</span>
                        <ArrowRight className="size-4 stroke-[1.5]" />
                      </>
                    )}
                  </Button>
                </div>
              </form>
            )}

            {step === "reset_password" && (
              <form onSubmit={handleResetPasswordSubmit} className="space-y-3">
                <div className="space-y-1">
                  <label htmlFor="new-password" className="block text-xs font-medium text-[#1F1B16]">
                    New password
                  </label>
                  <div className="relative">
                    <Icons8Icon
                      name="lock"
                      className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 size-4"
                    />
                    <Input
                      id="new-password"
                      type={showPassword ? "text" : "password"}
                      minLength={8}
                      required
                      autoFocus
                      autoComplete="new-password"
                      value={newPassword}
                      onChange={(e) => setNewPassword(e.target.value)}
                      placeholder="At least 8 characters"
                      className="pl-9 pr-11 h-10 bg-[#F7F4EE] focus:bg-white"
                    />
                    <button
                      type="button"
                      onClick={() => setShowPassword((v) => !v)}
                      aria-label={showPassword ? "Hide password" : "Show password"}
                      className="absolute right-0 top-1/2 -translate-y-1/2 inline-flex size-10 items-center justify-center rounded-lg text-[#7B7266] hover:text-[#1F1B16] cursor-pointer"
                    >
                      {showPassword ? (
                        <EyeOff className="size-4 stroke-[1.5]" />
                      ) : (
                        <Icons8Icon name="eye" className="size-4" />
                      )}
                    </button>
                  </div>
                </div>

                <div className="flex items-center gap-2">
                  <Button
                    type="button"
                    variant="outline"
                    size="lg"
                    disabled={isBusy}
                    onClick={() => resetToCredentials("signin")}
                    className="h-10"
                  >
                    <ArrowLeft className="size-4 stroke-[1.5]" />
                    <span>Cancel</span>
                  </Button>
                  <Button type="submit" variant="accent" size="lg" disabled={isBusy} className="flex-1 h-10">
                    {busyAction === "submit" ? (
                      <>
                        <Loader2 className="size-4 animate-spin" />
                        <span>Updating…</span>
                      </>
                    ) : (
                      <>
                        <span>Save &amp; sign in</span>
                        <ArrowRight className="size-4 stroke-[1.5]" />
                      </>
                    )}
                  </Button>
                </div>
              </form>
            )}
        </div>
        <footer className="auth-footer">
          DNX Intern Portal
          <a href="https://www.facebook.com/Itsmike.santiago/" target="_blank" rel="noopener noreferrer">Created by Mike Ryno Santiago</a>
        </footer>
      </div>
    </main>
  );
}
