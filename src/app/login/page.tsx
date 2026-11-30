import { Suspense } from "react";
import { redirect } from "next/navigation";
import { connection } from "next/server";
import { auth } from "@clerk/nextjs/server";
import { AuthForm } from "@/components/AuthForm";

async function LoginContent() {
  await connection();
  const { userId } = await auth();
  if (userId) {
    redirect("/");
  }
  return <AuthForm />;
}

export default function LoginPage() {
  return (
    <Suspense fallback={<div className="min-h-dvh bg-[#F8F8F6]" />}>
      <LoginContent />
    </Suspense>
  );
}
