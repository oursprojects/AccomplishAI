"use client";

import { useState } from "react";
import Image from "next/image";
import { useRouter, useSearchParams } from "next/navigation";
import { useSignIn, useSignUp } from "@clerk/nextjs";
import {
  ArrowLeft,
  ArrowRight,
  EyeOff,
  Loader2,
} from "lucide-react";
import { Icons8Icon } from "@/components/icons/Icons8Icon";
import { BlurFade } from "@/components/magicui/blur-fade";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { sanitizeRedirectPath } from "@/lib/redirect-safety";

type AuthMode = "signin" | "signup";
type AuthStep =
  | "credentials"
  | "verify_email_code"
  | "verify_mfa_code"
  | "verify_signup_code"
  | "reset_code"
  | "reset_password";

function extractClerkError(err: unknown, fallback: string): string {
  if (err && typeof err === "object") {
    const rec = err as {
      longMessage?: unknown;
      message?: unknown;
      errors?: Array<{ longMessage?: string; message?: string }>;
    };
    if (typeof rec.longMessage === "string" && rec.longMessage.trim()) return rec.longMessage;
    if (typeof rec.message === "string" && rec.message.trim()) return rec.message;
    const first = rec.errors?.[0];
    if (first?.longMessage) return first.longMessage;
    if (first?.message) return first.message;
  }
  return fallback;
}

function GoogleLogoIcon({ className = "size-4" }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true" className={className}>
      <path
        fill="#4285F4"
        d="M23.745 12.27c0-.7-.06-1.4-.19-2.07H12v4.51h6.6c-.29 1.52-1.14 2.82-2.4 3.68v3.05h3.88c2.27-2.09 3.665-5.17 3.665-9.17Z"
      />
      <path
        fill="#34A853"
        d="M12 24c3.3 0 6.08-1.09 8.1-2.96l-3.88-3.05c-1.08.72-2.46 1.15-4.22 1.15-3.25 0-6-2.19-6.98-5.14H1.02v3.14C3.03 21.13 7.21 24 12 24Z"
      />
      <path
        fill="#FBBC05"
        d="M5.02 14c-.25-.72-.39-1.49-.39-2.29s.14-1.57.39-2.29V6.28H1.02A11.98 11.98 0 0 0 0 11.71c0 1.93.46 3.76 1.02 5.43L5.02 14Z"
      />
      <path
        fill="#EA4335"
        d="M12 4.75c1.8 0 3.41.62 4.68 1.83l3.51-3.51C18.07 1.19 15.29 0 12 0 7.21 0 3.03 2.87 1.02 6.28l4 3.14C6 6.94 8.75 4.75 12 4.75Z"
      />
    </svg>
  );
}

export function AuthForm() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const safeNext = sanitizeRedirectPath(searchParams.get("next"), "/");
  const initialMode: AuthMode = searchParams.get("mode") === "signup" ? "signup" : "signin";
  const callbackError = searchParams.get("error");

  const { signIn, fetchStatus: signInFetchStatus } = useSignIn();
  const { signUp, fetchStatus: signUpFetchStatus } = useSignUp();

  const [mode, setMode] = useState<AuthMode>(initialMode);
  const [step, setStep] = useState<AuthStep>("credentials");
  const [useEmailCodeSignIn, setUseEmailCodeSignIn] = useState(false);

  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [code, setCode] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [busyAction, setBusyAction] = useState<"google" | "submit" | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(
    callbackError ? "Google sign-in could not be completed. Please try again." : null,
  );

  const isBusy =
    busyAction !== null || signInFetchStatus === "fetching" || signUpFetchStatus === "fetching";

  const callbackUrl =
    safeNext !== "/" ? `/sso-callback?next=${encodeURIComponent(safeNext)}` : "/sso-callback";

  function navigateAfterAuth({
    session,
    decorateUrl,
  }: {
    session?: { currentTask?: unknown } | null;
    decorateUrl: (url: string) => string;
  }) {
    const dest = decorateUrl(session?.currentTask ? "/" : safeNext);
    if (dest.startsWith("http")) {
      window.location.href = dest;
    } else {
      router.push(dest);
      router.refresh();
    }
  }

  async function finalizeSignIn() {
    if (!signIn) return;
    const { error: finErr } = await signIn.finalize({
      navigate: navigateAfterAuth,
    });
    if (finErr) {
      setError(extractClerkError(finErr, "Could not finalize sign-in."));
    }
  }

  async function finalizeSignUp() {
    if (!signUp) return;
    const { error: finErr } = await signUp.finalize({
      navigate: navigateAfterAuth,
    });
    if (finErr) {
      setError(extractClerkError(finErr, "Could not complete account setup."));
    }
  }

  async function handleGoogleSignIn() {
    setError(null);
    setNotice(null);
    if (!signIn) {
      setError("Authentication client is still loading. Please try again.");
      return;
    }

    setBusyAction("google");
    try {
      const { error: ssoErr } = await signIn.sso({
        strategy: "oauth_google",
        redirectUrl: safeNext,
        redirectCallbackUrl: callbackUrl,
      });
      if (ssoErr) {
        setError(extractClerkError(ssoErr, "Could not start Google sign-in."));
      }
    } finally {
      setBusyAction(null);
    }
  }

  async function handleCredentialsSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setNotice(null);

    const trimmedEmail = email.trim();
    if (!trimmedEmail || !trimmedEmail.includes("@")) {
      setError("Enter a valid email address.");
      return;
    }

    setBusyAction("submit");
    try {
      if (mode === "signup") {
        if (!signUp) {
          setError("Authentication client is still loading.");
          return;
        }
        if (password.length < 8) {
          setError("Password must be at least 8 characters.");
          return;
        }
        const { error: suErr } = await signUp.password({
          emailAddress: trimmedEmail,
          password,
        });
        if (suErr) {
          setError(extractClerkError(suErr, "Could not create account."));
          return;
        }
        if (signUp.status === "complete") {
          await finalizeSignUp();
          return;
        }
        const { error: sendErr } = await signUp.verifications.sendEmailCode();
        if (sendErr) {
          setError(extractClerkError(sendErr, "Could not send verification email."));
          return;
        }
        setCode("");
        setNotice(`Enter the 6-digit verification code sent to ${trimmedEmail}.`);
        setStep("verify_signup_code");
        return;
      }

      if (!signIn) {
        setError("Authentication client is still loading.");
        return;
      }

      if (useEmailCodeSignIn) {
        const { error: sendErr } = await signIn.emailCode.sendCode({
          emailAddress: trimmedEmail,
        });
        if (sendErr) {
          setError(extractClerkError(sendErr, "Could not send sign-in code."));
          return;
        }
        setCode("");
        setNotice(`Enter the 6-digit sign-in code sent to ${trimmedEmail}.`);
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
        setError(extractClerkError(pwErr, "Incorrect email or password."));
        return;
      }

      if (signIn.status === "complete") {
        await finalizeSignIn();
        return;
      }

      if (signIn.status === "needs_second_factor" || signIn.status === "needs_client_trust") {
        const { error: mfaErr } = await signIn.mfa.sendEmailCode();
        if (mfaErr) {
          setError(extractClerkError(mfaErr, "Additional verification required."));
          return;
        }
        setCode("");
        setNotice(`Enter the verification code sent to ${trimmedEmail}.`);
        setStep("verify_mfa_code");
        return;
      }

      if (signIn.status === "needs_first_factor") {
        const { error: codeErr } = await signIn.emailCode.sendCode({
          emailAddress: trimmedEmail,
        });
        if (codeErr) {
          setError(extractClerkError(codeErr, "Sign-in with email verification code or Google."));
          return;
        }
        setCode("");
        setNotice(`No password set yet — enter the sign-in code sent to ${trimmedEmail}.`);
        setStep("verify_email_code");
        return;
      }

      setError("Additional sign-in step required. Try Google or email verification code.");
    } finally {
      setBusyAction(null);
    }
  }

  async function handleStartPasswordReset() {
    setError(null);
    setNotice(null);
    const trimmedEmail = email.trim();
    if (!trimmedEmail || !trimmedEmail.includes("@")) {
      setError("Enter your account email address first to reset your password.");
      return;
    }
    if (!signIn) return;

    setBusyAction("submit");
    try {
      const { error: createErr } = await signIn.create({ identifier: trimmedEmail });
      if (createErr) {
        setError(extractClerkError(createErr, "Could not start password reset."));
        return;
      }
      const { error: sendErr } = await signIn.resetPasswordEmailCode.sendCode();
      if (sendErr) {
        setError(extractClerkError(sendErr, "Could not send password reset code."));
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

    setBusyAction("submit");
    try {
      if (step === "verify_signup_code" && signUp) {
        const { error: vErr } = await signUp.verifications.verifyEmailCode({ code: trimmedCode });
        if (vErr) {
          setError(extractClerkError(vErr, "Invalid verification code."));
          return;
        }
        if (signUp.status === "complete") {
          await finalizeSignUp();
        } else {
          setError("Verification incomplete. Please try again.");
        }
        return;
      }

      if (!signIn) return;

      if (step === "verify_email_code") {
        const { error: vErr } = await signIn.emailCode.verifyCode({ code: trimmedCode });
        if (vErr) {
          setError(extractClerkError(vErr, "Invalid sign-in code."));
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
          setError(extractClerkError(mErr, "Invalid verification code."));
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
          setError(extractClerkError(rErr, "Invalid reset code."));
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
        setError(extractClerkError(subErr, "Could not update password."));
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

  return (
    <div className="relative min-h-dvh w-full flex flex-col justify-between bg-[#F7F4EE] text-[#1F1B16] px-4 py-3 sm:px-6 sm:py-5 overflow-x-hidden">
      <header className="relative z-10 mx-auto w-full max-w-[920px] flex items-center justify-between gap-3 py-1 shrink-0">
        <div className="flex items-center gap-2.5">
          <Image
            src="/logo.png"
            alt="Accomplish AI"
            width={38}
            height={38}
            className="size-9 object-contain"
            priority
          />
          <div className="leading-tight">
            <span className="block text-base font-medium tracking-tight text-[#1F1B16]">Accomplish AI</span>
            <span className="block text-[11px] text-[#7B7266]">DNX Intern Portal</span>
          </div>
        </div>
        <div className="flex items-center gap-2">
          <span className="inline-flex items-center gap-1.5 rounded-full border border-[#E6DFD3] bg-white px-2.5 py-1 text-xs text-[#5E554A]">
            <Icons8Icon name="clock" className="size-3.5" />
            <span className="font-mono">UTC+8 · Manila</span>
          </span>
        </div>
      </header>

      <main className="relative z-10 flex-1 flex items-center justify-center py-3 sm:py-4">
        <BlurFade className="w-full max-w-[440px] lg:max-w-[920px]">
          <div className="relative rounded-2xl border border-[#E6DFD3] bg-white shadow-[0_12px_32px_rgba(31,27,22,0.06)] grid grid-cols-1 lg:grid-cols-12 overflow-hidden">
            {/* Editorial Archival Sheet Showcase */}
            <div className="hidden lg:flex lg:col-span-6 relative border-r border-[#E6DFD3] bg-[#EFE9DF] p-7 flex-col justify-between gap-5">
              <div className="space-y-2.5">
                <div className="flex items-center justify-between gap-2">
                  <span className="inline-flex items-center gap-1.5 rounded-full border border-[#D9D2C5] bg-white/80 px-2.5 py-0.5 text-xs font-medium text-[#5E554A]">
                    <span className="size-1.5 rounded-full bg-[#1D4ED8]" />
                    <span>Weekly OJT Workspace</span>
                  </span>
                  <span className="font-mono text-xs text-[#7B7266] tabular-nums">8.5&quot; × 11&quot;</span>
                </div>
                <h2 className="text-xl font-medium tracking-tight text-[#1F1B16] text-balance leading-snug">
                  Turn daily intern notes into print-ready weekly reports.
                </h2>
                <p className="text-xs leading-relaxed text-[#5E554A]">
                  Auto-mapped to your custom <code className="rounded bg-white/80 px-1 py-0.5 font-mono text-[11px]">.docx</code> template with AI drafting and exact hours tracking.
                </p>
              </div>

              <div className="rounded-xl border border-[#E6DFD3] bg-white p-4 shadow-[0_2px_6px_rgba(31,27,22,0.04)] space-y-3">
                <div className="flex items-center justify-between border-b border-[#E6DFD3] pb-2.5">
                  <div className="flex items-center gap-2.5">
                    <span className="flex size-8 items-center justify-center rounded-lg border border-[#E6DFD3] bg-[#F7F4EE]">
                      <Icons8Icon name="document" className="size-5" />
                    </span>
                    <div>
                      <p className="text-xs font-medium text-[#1F1B16]">
                        Weekly Accomplishment Sheet
                      </p>
                      <p className="font-mono text-[11px] text-[#7B7266]">Mon – Fri · Live Sync</p>
                    </div>
                  </div>
                  <span className="inline-flex items-center gap-1 rounded-full border border-[#BCE3CA] bg-[#EEF8F2] px-2 py-0.5 text-[11px] font-medium text-[#14532D]">
                    <Icons8Icon name="approval" className="size-3.5" />
                    <span>Ready</span>
                  </span>
                </div>

                <div className="space-y-2">
                  {[
                    { day: "Mon", w: "w-4/5", hrs: "8h", active: false },
                    { day: "Tue", w: "w-11/12", hrs: "8h", active: false },
                    { day: "Wed", w: "w-3/4", hrs: "8h", active: false },
                    { day: "Thu", w: "w-5/6", hrs: "8h", active: false },
                    { day: "Fri", w: "w-4/5", hrs: "8h", active: true },
                  ].map((row) => (
                    <div key={row.day} className="flex items-center gap-2.5">
                      <span className="w-7 font-mono text-xs text-[#7B7266]">{row.day}</span>
                      <div className="flex-1 h-2 rounded-full bg-[#EFE9DF] overflow-hidden">
                        <div className={`h-full rounded-full ${row.active ? "bg-[#1D4ED8]" : "bg-[#C7BFB2]"} ${row.w}`} />
                      </div>
                      <span className="w-7 text-right font-mono text-xs text-[#1F1B16] tabular-nums">
                        {row.hrs}
                      </span>
                    </div>
                  ))}
                </div>

                <div className="flex items-center justify-between border-t border-[#E6DFD3] pt-2.5 text-xs text-[#5E554A]">
                  <span className="inline-flex items-center gap-2 font-mono text-[11px]">
                    <span className="inline-flex items-center gap-1">
                      <Icons8Icon name="document" className="size-3.5" />.docx
                    </span>
                    <span className="inline-flex items-center gap-1">
                      <Icons8Icon name="pdf" className="size-3.5" />.pdf
                    </span>
                    <span className="inline-flex items-center gap-1">
                      <Icons8Icon name="excel" className="size-3.5" />.xlsx
                    </span>
                  </span>
                  <span className="font-mono font-medium text-[#1E40AF] tabular-nums">40.0 hrs</span>
                </div>
              </div>

              <div className="grid grid-cols-3 gap-2">
                <div className="flex items-center gap-2 rounded-lg border border-[#E6DFD3] bg-white/75 px-2.5 py-2">
                  <Icons8Icon name="ai-sparkles" className="size-4.5" />
                  <span className="text-[11px] font-medium text-[#1F1B16] leading-tight">AI Drafting</span>
                </div>
                <div className="flex items-center gap-2 rounded-lg border border-[#E6DFD3] bg-white/75 px-2.5 py-2">
                  <Icons8Icon name="preview" className="size-4.5" />
                  <span className="text-[11px] font-medium text-[#1F1B16] leading-tight">Live DOCX</span>
                </div>
                <div className="flex items-center gap-2 rounded-lg border border-[#E6DFD3] bg-white/75 px-2.5 py-2">
                  <Icons8Icon name="goal" className="size-4.5" />
                  <span className="text-[11px] font-medium text-[#1F1B16] leading-tight">OJT Quota</span>
                </div>
              </div>
            </div>

            {/* Sign-in / Sign-up Form Column */}
            <div className="lg:col-span-6 p-6 sm:p-8 flex flex-col justify-center space-y-4">
              {step === "credentials" && (
                <div
                  role="tablist"
                  aria-label="Authentication mode"
                  className="grid grid-cols-2 rounded-xl border border-[#E6DFD3] bg-[#F7F4EE] p-1 text-xs font-medium"
                >
                  <button
                    type="button"
                    role="tab"
                    aria-selected={mode === "signin"}
                    onClick={() => resetToCredentials("signin")}
                    className={`rounded-lg py-2 transition-all cursor-pointer ${
                      mode === "signin"
                        ? "bg-white text-[#1F1B16] shadow-[0_1px_2px_rgba(31,27,22,0.08)] border border-[#E6DFD3]"
                        : "text-[#5E554A] hover:text-[#1F1B16]"
                    }`}
                  >
                    Sign in
                  </button>
                  <button
                    type="button"
                    role="tab"
                    aria-selected={mode === "signup"}
                    onClick={() => resetToCredentials("signup")}
                    className={`rounded-lg py-2 transition-all cursor-pointer ${
                      mode === "signup"
                        ? "bg-white text-[#1F1B16] shadow-[0_1px_2px_rgba(31,27,22,0.08)] border border-[#E6DFD3]"
                        : "text-[#5E554A] hover:text-[#1F1B16]"
                    }`}
                  >
                    Create account
                  </button>
                </div>
              )}

              <div className="space-y-1">
                <div className="flex items-center gap-2.5">
                  <Icons8Icon
                    name={
                      step === "reset_password"
                        ? "lock"
                        : step !== "credentials"
                          ? "mail"
                          : mode === "signup"
                            ? "profile"
                            : "sign"
                    }
                    className="size-6 shrink-0"
                  />
                  <h1 className="text-xl sm:text-2xl font-medium tracking-tight text-[#1F1B16] text-balance">
                    {step !== "credentials"
                      ? step === "reset_password"
                        ? "Set new password"
                        : "Verify your email"
                      : mode === "signup"
                        ? "Create intern account"
                        : "Welcome back"}
                  </h1>
                </div>
                <p className="text-xs sm:text-sm text-[#5E554A] text-pretty">
                  {step !== "credentials"
                    ? notice || "Complete email verification to continue"
                    : mode === "signup"
                      ? "Get started with Google or email to organize weekly reports"
                      : "Continue with Google or sign in with your workspace email"}
                </p>
              </div>

              {error && (
                <Alert variant="destructive" role="alert" className="py-2.5 text-xs">
                  <AlertDescription className="flex items-center gap-2">
                    <Icons8Icon name="warning" className="size-4 shrink-0" />
                    <span>{error}</span>
                  </AlertDescription>
                </Alert>
              )}

              {step === "credentials" && (
                <>
                  <Button
                    type="button"
                    variant="outline"
                    size="lg"
                    disabled={isBusy}
                    onClick={handleGoogleSignIn}
                    className="w-full min-h-[44px] bg-white hover:bg-[#F7F4EE] border-[#D9D2C5] text-[#1F1B16] font-medium justify-center gap-2.5 shadow-[0_1px_2px_rgba(31,27,22,0.03)]"
                  >
                    {busyAction === "google" ? (
                      <>
                        <Loader2 className="size-4 animate-spin" />
                        <span>Redirecting to Google…</span>
                      </>
                    ) : (
                      <>
                        <GoogleLogoIcon className="size-4 shrink-0" />
                        <span>Continue with Google</span>
                      </>
                    )}
                  </Button>

                  <div className="relative flex items-center py-0.5">
                    <div className="flex-1 border-t border-[#E6DFD3]" />
                    <span className="px-3 text-[11px] font-medium uppercase tracking-wider text-[#7B7266]">
                      or continue with email
                    </span>
                    <div className="flex-1 border-t border-[#E6DFD3]" />
                  </div>

                  <form onSubmit={handleCredentialsSubmit} className="space-y-3">
                    <div className="space-y-1.5">
                      <label htmlFor="email" className="block text-xs font-medium text-[#1F1B16]">
                        Email address
                      </label>
                      <div className="relative">
                        <Icons8Icon name="mail" className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 size-4" />
                        <Input
                          id="email"
                          type="email"
                          required
                          autoComplete="email"
                          aria-invalid={Boolean(error)}
                          value={email}
                          onChange={(e) => setEmail(e.target.value)}
                          placeholder="intern@gmail.com"
                          className="pl-9 h-10 bg-[#F7F4EE] focus:bg-white"
                        />
                      </div>
                    </div>

                    {(!useEmailCodeSignIn || mode === "signup") && (
                      <div className="space-y-1.5">
                        <div className="flex items-center justify-between gap-2">
                          <label htmlFor="password" className="block text-xs font-medium text-[#1F1B16]">
                            Password
                          </label>
                          {mode === "signin" && (
                            <div className="flex items-center gap-3 text-xs">
                              <button
                                type="button"
                                onClick={() => {
                                  setError(null);
                                  setUseEmailCodeSignIn(true);
                                }}
                                className="text-[#1E40AF] hover:underline cursor-pointer"
                              >
                                Use email code
                              </button>
                              <button
                                type="button"
                                onClick={handleStartPasswordReset}
                                className="text-[#5E554A] hover:text-[#1F1B16] hover:underline cursor-pointer"
                              >
                                Forgot?
                              </button>
                            </div>
                          )}
                        </div>
                        <div className="relative">
                          <Icons8Icon name="lock" className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 size-4" />
                          <Input
                            id="password"
                            type={showPassword ? "text" : "password"}
                            required
                            minLength={mode === "signup" ? 8 : 6}
                            autoComplete={mode === "signup" ? "new-password" : "current-password"}
                            aria-invalid={Boolean(error)}
                            value={password}
                            onChange={(e) => setPassword(e.target.value)}
                            placeholder={mode === "signup" ? "At least 8 characters" : "Enter your password"}
                            className="pl-9 pr-11 h-10 bg-[#F7F4EE] focus:bg-white"
                          />
                          <button
                            type="button"
                            onClick={() => setShowPassword((v) => !v)}
                            aria-label={showPassword ? "Hide password" : "Show password"}
                            className="absolute right-0 top-1/2 -translate-y-1/2 inline-flex min-h-[40px] min-w-[40px] items-center justify-center rounded-lg text-[#7B7266] hover:text-[#1F1B16] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#1D4ED8]/40 transition-colors cursor-pointer"
                          >
                            {showPassword ? <EyeOff className="size-4 stroke-[1.5]" /> : <Icons8Icon name="eye" className="size-4" />}
                          </button>
                        </div>
                      </div>
                    )}

                    {mode === "signin" && useEmailCodeSignIn && (
                      <div className="flex items-center justify-between gap-2 rounded-xl border border-[#E6DFD3] bg-[#F7F4EE] px-3 py-2.5 text-xs text-[#5E554A]">
                        <span className="inline-flex items-center gap-2">
                          <Icons8Icon name="mail" className="size-4 shrink-0" />
                          <span>We&apos;ll email a 6-digit login code</span>
                        </span>
                        <button
                          type="button"
                          onClick={() => {
                            setError(null);
                            setUseEmailCodeSignIn(false);
                          }}
                          className="font-medium text-[#1E40AF] hover:underline shrink-0 cursor-pointer"
                        >
                          Use password
                        </button>
                      </div>
                    )}

                    {mode === "signup" && <div id="clerk-captcha" />}

                    <Button type="submit" variant="accent" size="lg" disabled={isBusy} className="w-full min-h-[44px]">
                      {busyAction === "submit" ? (
                        <>
                          <Loader2 className="size-4 animate-spin" />
                          <span>{mode === "signup" ? "Creating account…" : "Signing in…"}</span>
                        </>
                      ) : (
                        <>
                          <span>
                            {mode === "signup"
                              ? "Create account"
                              : useEmailCodeSignIn
                                ? "Send sign-in code"
                                : "Sign in to workspace"}
                          </span>
                          <ArrowRight className="size-4 stroke-[1.5]" />
                        </>
                      )}
                    </Button>
                  </form>

                  <div className="flex items-center justify-between gap-2 pt-1 border-t border-[#F0EAE0] text-xs text-[#5E554A]">
                    <span>
                      {mode === "signup" ? "Already have an account?" : "New intern?"}{" "}
                      <button
                        type="button"
                        onClick={() => resetToCredentials(mode === "signup" ? "signin" : "signup")}
                        className="font-medium text-[#1E40AF] hover:underline cursor-pointer"
                      >
                        {mode === "signup" ? "Sign in" : "Create account"}
                      </button>
                    </span>
                    <span className="inline-flex items-center gap-1.5 text-xs text-[#7B7266] shrink-0">
                      <Icons8Icon name="shield" className="size-4" />
                      <span className="hidden sm:inline">Protected by Clerk</span>
                    </span>
                  </div>
                </>
              )}

              {(step === "verify_email_code" ||
                step === "verify_mfa_code" ||
                step === "verify_signup_code" ||
                step === "reset_code") && (
                <form onSubmit={handleVerifyCodeSubmit} className="space-y-3.5">
                  <div className="space-y-1.5">
                    <label htmlFor="otp-code" className="block text-xs font-medium text-[#1F1B16]">
                      6-digit verification code
                    </label>
                    <div className="relative">
                      <Icons8Icon name="key" className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 size-4" />
                      <Input
                        id="otp-code"
                        type="text"
                        inputMode="numeric"
                        autoComplete="one-time-code"
                        autoFocus
                        required
                        value={code}
                        onChange={(e) => setCode(e.target.value)}
                        placeholder="123456"
                        className="pl-9 h-10 bg-[#F7F4EE] focus:bg-white font-mono tracking-widest"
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
                      className="min-h-[44px]"
                    >
                      <ArrowLeft className="size-4 stroke-[1.5]" />
                      <span>Back</span>
                    </Button>
                    <Button type="submit" variant="accent" size="lg" disabled={isBusy} className="flex-1 min-h-[44px]">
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
                <form onSubmit={handleResetPasswordSubmit} className="space-y-3.5">
                  <div className="space-y-1.5">
                    <label htmlFor="new-password" className="block text-xs font-medium text-[#1F1B16]">
                      New password
                    </label>
                    <div className="relative">
                      <Icons8Icon name="lock" className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 size-4" />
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
                        className="absolute right-0 top-1/2 -translate-y-1/2 inline-flex min-h-[40px] min-w-[40px] items-center justify-center rounded-lg text-[#7B7266] hover:text-[#1F1B16] cursor-pointer"
                      >
                        {showPassword ? <EyeOff className="size-4 stroke-[1.5]" /> : <Icons8Icon name="eye" className="size-4" />}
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
                      className="min-h-[44px]"
                    >
                      <ArrowLeft className="size-4 stroke-[1.5]" />
                      <span>Cancel</span>
                    </Button>
                    <Button type="submit" variant="accent" size="lg" disabled={isBusy} className="flex-1 min-h-[44px]">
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
          </div>
        </BlurFade>
      </main>

      <footer className="relative z-10 mx-auto w-full max-w-[920px] border-t border-[#E6DFD3] pt-3 flex flex-wrap items-center justify-between gap-3 text-xs text-[#5E554A] shrink-0">
        <div className="flex flex-wrap items-center gap-2.5">
          <span>
            Created by <span className="font-medium text-[#1F1B16]">Mike Ryno Santiago</span> — DNX Intern
          </span>
          <a
            href="https://www.facebook.com/Itsmike.santiago/"
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center gap-1.5 rounded-full border border-[#D9D2C5] bg-white px-2.5 py-1 text-xs font-medium text-[#1F1B16] hover:bg-[#EFE9DF] hover:border-[#C7BFB2] transition-colors"
          >
            <Icons8Icon name="facebook" className="size-3.5" />
            <span>Facebook</span>
          </a>
        </div>
        <span className="font-mono text-xs text-[#7B7266]">Accomplish AI · 2026</span>
      </footer>
    </div>
  );
}
