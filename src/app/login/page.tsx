import { Suspense } from "react";
import { redirect } from "next/navigation";
import { connection } from "next/server";
import { auth, currentUser } from "@clerk/nextjs/server";
import { createAntiBotChallenge } from "@/lib/anti-bot";
import { createAdminClient, getUser } from "@/lib/supabase/server";
import { AuthForm } from "@/components/AuthForm";

async function LoginContent() {
  await connection();
  const { user } = await getUser();
  if (user) {
    redirect("/");
  }

  // If a Clerk session is active without an approved workspace account, resolve status & pass it to AuthForm to sign out cleanly
  let unapprovedSession: { email: string; status: "no_account" | "pending_approval" | "request_rejected" } | null =
    null;

  const { userId } = await auth();
  if (userId) {
    const clerkUser = await currentUser();
    const email =
      clerkUser?.primaryEmailAddress?.emailAddress?.toLowerCase().trim() ||
      clerkUser?.emailAddresses[0]?.emailAddress?.toLowerCase().trim() ||
      "";
    let status: "no_account" | "pending_approval" | "request_rejected" = "no_account";
    if (email) {
      try {
        const adminClient = createAdminClient();
        const { data: reqRow } = await adminClient
          .from("account_requests")
          .select("status")
          .eq("email", email)
          .maybeSingle();
        if (reqRow?.status === "pending") status = "pending_approval";
        else if (reqRow?.status === "rejected") status = "request_rejected";
      } catch {
        status = "no_account";
      }
    }
    unapprovedSession = { email, status };
  }

  const initialChallenge = createAntiBotChallenge();
  return <AuthForm initialChallenge={initialChallenge} unapprovedSession={unapprovedSession} />;
}

export default function LoginPage() {
  return (
    <Suspense fallback={<div className="min-h-dvh bg-[#F7F4EE]" />}>
      <LoginContent />
    </Suspense>
  );
}
