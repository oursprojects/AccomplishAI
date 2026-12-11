import { Suspense } from "react";
import { AuthEntry } from "@/components/AuthEntry";
import { PageTransitionLoader } from "@/components/PageTransitionLoader";

async function SignupContent({ searchParams }: { searchParams: Promise<{ next?: string }> }) {
  return <AuthEntry mode="signup" next={(await searchParams).next} />;
}

export default function SignupPage({ searchParams }: { searchParams: Promise<{ next?: string }> }) {
  return (
    <Suspense fallback={<PageTransitionLoader label="Preparing your access request…" />}>
      <SignupContent searchParams={searchParams} />
    </Suspense>
  );
}
