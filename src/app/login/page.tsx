import { Suspense } from "react";
import { redirect } from "next/navigation";
import { AuthEntry } from "@/components/AuthEntry";
import { PageTransitionLoader } from "@/components/PageTransitionLoader";

async function LoginContent({ searchParams }: { searchParams: Promise<{ next?: string; mode?: string }> }) {
  const params = await searchParams;
  if (params.mode === "signup") {
    const query = new URLSearchParams(params);
    query.delete("mode");
    redirect(query.size ? `/signup?${query}` : "/signup");
  }
  return <AuthEntry mode="signin" next={params.next} />;
}

export default function LoginPage({ searchParams }: { searchParams: Promise<{ next?: string; mode?: string }> }) {
  return (
    <Suspense fallback={<PageTransitionLoader label="Preparing sign-in…" />}>
      <LoginContent searchParams={searchParams} />
    </Suspense>
  );
}
